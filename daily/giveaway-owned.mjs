import {ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,MessageFlags,SlashCommandBuilder} from 'discord.js';
import {eventTimes,isActivityDay,dateKey} from './time.mjs';
import {initializeGiveawayStore,prepareGiveaway,enterGiveaway,freezeAndDrawGiveaway} from './giveaway-store.mjs';
import {activityRules} from './activity-rules.mjs';
import {recoverGiveawayMessage} from './giveaway-message-recovery.mjs';
import {giveawayMessageStart} from './giveaway-count-window.mjs';

const DAY=86400000;
const snowflake=/^\d{17,20}$/;
export const ownedListCommand=new SlashCommandBuilder().setName('giveaway-list').setDescription('查詢指定日期的 Giveaway 報名與取消紀錄（僅 MOD）').setDefaultMemberPermissions(0).addStringOption(o=>o.setName('date').setDescription('活動日期 YYYY-MM-DD（台灣時間）').setRequired(true));
const button=(day,disabled=false,commitment=null)=>[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`owned-giveaway:${day}:join${commitment ? ':'+commitment : ''}`).setLabel('🎉 參加抽獎').setStyle(ButtonStyle.Primary).setDisabled(disabled))];
function content(day) {
  const {start,end}=eventTimes(day,'giveaway');
  return `🎉 **GIVEAWAY** 🎉\n\n**2U × 2 位**\n開始：<t:${Math.floor(start/1000)}:F>\n截止並開獎：<t:${Math.floor(end/1000)}:F>`;
}
export function createOwnedGiveaway({sql,incidentSql=sql,guildId,channelId,modChannelId,moderatorRoleId,unverifiedRoleId,enabledFrom,eligible,preflight,send,botId,canOpen=()=>true,now=Date.now,logger=console}) {
  if(!isActivityDay(enabledFrom) || ![guildId,channelId,modChannelId,moderatorRoleId].every(id=>snowflake.test(id||''))) throw Error('GIVEAWAY_OWNED_CONFIG_INVALID');
  async function initialize(){
    await initializeGiveawayStore(sql);
    await sql`CREATE TABLE IF NOT EXISTS daily_owned_giveaway_report_pages (day text NOT NULL,page integer NOT NULL,message_id text NOT NULL,PRIMARY KEY(day,page))`;
  }
  async function open(day,channel) {
    if(!canOpen()) throw Error('GIVEAWAY_TRANSITION_NOT_READY');
    let event=await prepareGiveaway(sql,day);
    if(event.state!=='open' || event.message_id) return;
    if(now()>=endTime(day)) throw Error('GIVEAWAY_OPEN_WINDOW_ENDED');
    if(!event.announcement_id) {
      const announcement=await send(channel,{content:`🎉 **Giveaway 抽獎**\n\n${activityRules(day,'giveaway')}`},`owned-rules:${day}`);
      await sql`UPDATE daily_owned_giveaways SET announcement_id=${announcement.id} WHERE day=${day} AND announcement_id IS NULL AND state='open'`;
    }
    const embed=new EmbedBuilder().setColor(0xf7a723).setDescription(content(day));
    const msg=await send(channel,{content:`🎉 **GIVEAWAY** 🎉\n${day}`,embeds:[embed],components:button(day,false,event.commitment)},`owned-open:${day}`);
    await sql`UPDATE daily_owned_giveaways SET message_id=${msg.id} WHERE day=${day} AND message_id IS NULL AND state='open'`;
  }
  async function close(day,channel,modChannel) {
    const [pending]=await sql`SELECT message_id,commitment FROM daily_owned_giveaways WHERE day=${day}`;
    if(pending && !pending.message_id) {
      const currentBotId=typeof botId==='function'?botId():botId;
      if(!snowflake.test(currentBotId||'')) throw Error('GIVEAWAY_RECOVERY_BOT_ID_REQUIRED');
      const recovered=await recoverGiveawayMessage({channel,day,commitment:pending.commitment,botId:currentBotId});
      if(!recovered) throw Error('GIVEAWAY_RECOVERY_MESSAGE_NOT_FOUND');
      await sql`UPDATE daily_owned_giveaways SET message_id=${recovered.id} WHERE day=${day} AND message_id IS NULL AND state='open'`;
      const [confirmed]=await sql`SELECT message_id FROM daily_owned_giveaways WHERE day=${day}`;
      if(confirmed?.message_id!==recovered.id) throw Error('GIVEAWAY_RECOVERY_MESSAGE_CONFLICT');
    }
    const event=await freezeAndDrawGiveaway(sql,day), result=event.result;
    if(!event.result_message_id) {
      const winners=result.winners.map(id=>`<@${id}>`).join('、')||'無';
      const text=`🎊 **GIVEAWAY ENDED** 🎊\n\n**獎品：**2U × 2 位\n**得獎者：**${winners}\n**合格報名：**${result.candidates.length} 人\n由 MOD 人工發獎。\n\n抽獎版本：\`${result.version}\`\n名單摘要：\`${result.candidateHash}\`\n公開種子：\`${result.seed}\``;
      const msg=await send(channel,{content:text,allowedMentions:{parse:[]}},`owned-result:${day}`);
      await sql`UPDATE daily_owned_giveaways SET result_message_id=${msg.id} WHERE day=${day} AND result_message_id IS NULL`;
    }
    if(event.message_id && !event.button_disabled) {
      const msg=await channel.messages.fetch(event.message_id);
      await msg.edit({components:button(day,true)});
      await sql`UPDATE daily_owned_giveaways SET button_disabled=true WHERE day=${day} AND button_disabled=false`;
    }
  }
  const endTime=day=>eventTimes(day,'giveaway').end;
  const alerts=new Map();
  async function notifyFailure(channel,day,stage,error) {
    logger.error('DAILY_OWNED_GIVEAWAY_FAILED',stage,day,error);
    const key=`${day}:${stage}`,last=alerts.get(key) || 0;
    if(now()-last<3600000) return;
    try {
      await channel.send({content:`<@&${moderatorRoleId}> ${day} Giveaway ${stage==='open'?'開場':'結算或報告'}尚未完成，系統會繼續重試，請檢查日誌。`,allowedMentions:{roles:[moderatorRoleId]}});
      alerts.set(key,now());
    } catch(alertError) { logger.error('DAILY_OWNED_GIVEAWAY_ALERT_FAILED',alertError); }
  }
  async function tick({channel,modChannel}) {
    const time=now();
    const unfinished=await sql`SELECT day FROM daily_owned_giveaways WHERE day>=${enabledFrom} AND (state<>'drawn' OR result_message_id IS NULL OR button_disabled=false) ORDER BY day`;
    for(const {day} of unfinished) if(time>=endTime(day)) {
      try {await close(day,channel,modChannel);}
      catch(error) {await notifyFailure(modChannel,day,'close',error);}
    }
    for(const day of [dateKey(time-DAY),dateKey(time)]) if(day>=enabledFrom && isActivityDay(day)) {
      const {start,end}=eventTimes(day,'giveaway');
      if(time>=start&&time<end) {
        try {await open(day,channel);}
        catch(error) {await notifyFailure(modChannel,day,'open',error);}
      }
    }
  }
  async function handle(interaction) {
    if(!interaction.isButton() || !interaction.customId.startsWith('owned-giveaway:')) return false;
    const [,day,action]=interaction.customId.split(':');
    if(interaction.guildId!==guildId || interaction.channelId!==channelId || day<enabledFrom || !isActivityDay(day) || action!=='join') return false;
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    try {
      const time=now(),{start,end}=eventTimes(day,'giveaway');
      if(time<start||time>=end) {await interaction.editReply('本場活動尚未開始或已截止。');return true;}
      const [event]=await sql`SELECT message_id,state FROM daily_owned_giveaways WHERE day=${day}`;
      if(!event || event.state!=='open' || event.message_id!==interaction.message.id) {await interaction.editReply('無法確認這場活動，請聯絡 MOD。');return true;}
      const userId = interaction.user.id;
      const readEntry = async () => (await sql`SELECT entered_at,cancelled_by,warned_at,warning_id FROM daily_owned_giveaway_entries WHERE day=${day} AND user_id=${userId}`)[0];
      await preflight();
      let member=await interaction.guild.members.fetch({user:interaction.user.id,force:true});
      if(!member.roles?.cache) throw Error('GIVEAWAY_MEMBER_ROLES_UNAVAILABLE');
      if(member.user?.bot || (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId))) {await interaction.editReply('目前無法參加，請先完成伺服器驗證。');return true;}
      const entry = await readEntry();
      if(entry?.cancelled_by) {await interaction.editReply('本場參賽資格已被取消，請聯絡 MOD。');return true;}
      if(entry?.entered_at) {await interaction.editReply('你已成功報名本場抽獎，不需要再次報名。');return true;}
      const countFrom = giveawayMessageStart(start, entry?.warned_at);
      if(time<countFrom || !await eligible(interaction.guild,userId,20,time,countFrom)) {
        await interaction.editReply(entry?.warned_at ? '警告後重新累積的 Group Chat 發言尚未達 20 則。' : '本場 Group Chat 發言尚未達 20 則。');
        return true;
      }
      member=await interaction.guild.members.fetch({user:interaction.user.id,force:true});
      if(!member.roles?.cache || member.user?.bot || (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId))) {await interaction.editReply('目前無法參加，請先完成伺服器驗證。');return true;}
      const result=await enterGiveaway(sql,{day,userId,messageId:interaction.message.id,warningId:entry?.warning_id});
      if(result.entered) {await interaction.editReply('報名成功！每人本場可參加一次。');return true;}
      // A fresh statement reads a concurrent cancellation or prior entry
      // after the write has finished, instead of guessing from a stale view.
      const current = await readEntry();
      if(current?.cancelled_by) await interaction.editReply('本場參賽資格已被取消，請聯絡 MOD。');
      else if(current?.entered_at) await interaction.editReply('你已成功報名本場抽獎，不需要再次報名。');
      else if(current?.warning_id && current.warning_id!==entry?.warning_id) await interaction.editReply('本場發言次數已由 MOD 重置，請重新累積 20 則後再報名。');
      else await interaction.editReply('目前未能完成報名，活動可能已截止；請聯絡 MOD 確認。');
    } catch(error) {console.error('OWNED_GIVEAWAY_ENTRY_FAILED',error);await interaction.editReply('目前無法驗證資格，請稍後重試或聯絡 MOD。');}
    return true;
  }
  return {initialize,tick,handle};
}
