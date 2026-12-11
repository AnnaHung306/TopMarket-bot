import {ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,MessageFlags,SlashCommandBuilder} from 'discord.js';
import {eventTimes,isActivityDay,dateKey} from './time.mjs';
import {initializeGiveawayStore,prepareGiveaway,enterGiveaway,freezeAndDrawGiveaway} from './giveaway-store.mjs';
import {activityRules} from './activity-rules.mjs';
import {recoverGiveawayMessage} from './giveaway-message-recovery.mjs';

const DAY=86400000;
const snowflake=/^\d{17,20}$/;
export const ownedListCommand=new SlashCommandBuilder().setName('giveaway-list').setDescription('查詢指定日期的 Giveaway 報名與取消紀錄（僅 MOD）').setDefaultMemberPermissions(0).addStringOption(o=>o.setName('date').setDescription('活動日期 YYYY-MM-DD（台灣時間）').setRequired(true));
const button=(day,disabled=false)=>[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`owned-giveaway:${day}:join`).setLabel('🎉 參加抽獎').setStyle(ButtonStyle.Primary).setDisabled(disabled))];
function content(day,commitment) {
  const {start,end}=eventTimes(day,'giveaway');
  return `🎉 **GIVEAWAY** 🎉\n\n**2U × 2 位**\n開始：<t:${Math.floor(start/1000)}:F>\n截止並開獎：<t:${Math.floor(end/1000)}:F>\n\n**參加方式：**本場期間在 Group Chat 文字頻道累積 20 則發言後，點下方按鈕報名。討論串與機器人訊息不計；MOD 也須符合發言條件。\n禁止無意義刷頻，MOD 可取消當日兩項活動資格；發現刷頻可 tag MOD 檢舉。\n09:00 至 10:00 不計發言；週末不開新場，週五場週六開獎。\n每人僅能報名一次，抽出兩名不同得獎者，每人 2U，由 MOD 人工發放；問題請開 ticket 並附上活動與時間。\n\n抽獎承諾（SHA-256）：\`${commitment}\``;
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
    const embed=new EmbedBuilder().setColor(0xf7a723).setDescription(content(day,event.commitment));
    const msg=await send(channel,{content:`🎉 **GIVEAWAY** 🎉\n${day}`,embeds:[embed],components:button(day)},`owned-open:${day}`);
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
    if(now()>=endTime(day)+3600000) await report(day,event,modChannel);
  }
  async function report(day,event,channel) {
    if(event.mod_message_id) return;
    const rows=await sql`SELECT user_id,entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`;
    const {start,end}=eventTimes(day,'giveaway');
    const userIds=rows.map(row=>row.user_id);
    const incidents=await incidentSql`SELECT user_id,count(*)::int AS warnings,count(*) FILTER (WHERE review_status='pending')::int AS pending FROM discord_repeat_incidents WHERE guild_id=${guildId} AND user_id=ANY(${userIds}::text[]) AND detected_at>=${new Date(start).toISOString()}::timestamptz AND detected_at<${new Date(end).toISOString()}::timestamptz GROUP BY user_id`;
    const incidentByUser=new Map(incidents.map(row=>[row.user_id,row]));
    const winners=event.result.winners.map(id=>`<@${id}>（${id}）：2U`).join('\n')||'無';
    const pages=[`<@&${moderatorRoleId}> 🏆 **${day} Giveaway 結算**\n${winners}\n請核對中獎者 Discord 與綁定錢包，再由 MOD 發放。\n\n**報名與資格紀錄：**`];
    for(const row of rows){
      const incident=incidentByUser.get(row.user_id);
      const line=`<@${row.user_id}>（${row.user_id}）：${row.cancelled_by?'MOD 已取消':row.entered_at?'已報名':'未報名'}；刷頻提示 ${incident?.warnings ?? 0} 次（${incident?.pending ?? 0} 次待審）`;
      if(pages.at(-1).length+line.length+1>1800) pages.push(`**${day} Giveaway 名單（續）**`);
      pages[pages.length-1]+=`\n${line}`;
    }
    if(!rows.length) pages[0]+='\n無報名紀錄。';
    for(let i=0;i<pages.length;i++) {
      const [saved]=await sql`SELECT message_id FROM daily_owned_giveaway_report_pages WHERE day=${day} AND page=${i}`;
      if(saved) continue;
      const msg=await send(channel,{content:pages[i],allowedMentions:{roles:i===0?[moderatorRoleId]:[],users:[]}},`owned-report:${i}:${day}`);
      await sql`INSERT INTO daily_owned_giveaway_report_pages(day,page,message_id) VALUES (${day},${i},${msg.id}) ON CONFLICT DO NOTHING`;
    }
    const [first]=await sql`SELECT message_id FROM daily_owned_giveaway_report_pages WHERE day=${day} AND page=0`;
    if(first) await sql`UPDATE daily_owned_giveaways SET mod_message_id=${first.message_id} WHERE day=${day} AND mod_message_id IS NULL`;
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
    const unfinished=await sql`SELECT day FROM daily_owned_giveaways WHERE day>=${enabledFrom} AND (state<>'drawn' OR result_message_id IS NULL OR mod_message_id IS NULL) ORDER BY day`;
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
      await preflight();
      let member=await interaction.guild.members.fetch({user:interaction.user.id,force:true});
      if(!member.roles?.cache) throw Error('GIVEAWAY_MEMBER_ROLES_UNAVAILABLE');
      if(member.user?.bot || (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId))) {await interaction.editReply('目前無法參加，請先完成伺服器驗證。');return true;}
      if(!await eligible(interaction.guild,interaction.user.id,20,time,start)) {await interaction.editReply('本場 Group Chat 發言尚未達 20 則。');return true;}
      member=await interaction.guild.members.fetch({user:interaction.user.id,force:true});
      if(!member.roles?.cache || member.user?.bot || (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId))) {await interaction.editReply('目前無法參加，請先完成伺服器驗證。');return true;}
      const result=await enterGiveaway(sql,{day,userId:interaction.user.id,messageId:interaction.message.id});
      if(result.entered) {await interaction.editReply('報名成功！每人本場可參加一次。');return true;}
      // A fresh statement reads a concurrent cancellation or prior entry
      // after the write has finished, instead of guessing from a stale view.
      const [entry]=await sql`SELECT entered_at,cancelled_by FROM daily_owned_giveaway_entries WHERE day=${day} AND user_id=${interaction.user.id}`;
      if(entry?.cancelled_by) await interaction.editReply('本場參賽資格已被取消，請聯絡 MOD。');
      else if(entry?.entered_at) await interaction.editReply('你已成功報名本場抽獎，不需要再次報名。');
      else await interaction.editReply('目前未能完成報名，活動可能已截止；請聯絡 MOD 確認。');
    } catch(error) {console.error('OWNED_GIVEAWAY_ENTRY_FAILED',error);await interaction.editReply('目前無法驗證資格，請稍後重試或聯絡 MOD。');}
    return true;
  }
  return {initialize,tick,handle};
}
