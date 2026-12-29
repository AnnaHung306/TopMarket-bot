import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, escapeMarkdown, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { dateKey, midnight, eventTimes, isActivityDay } from './time.mjs';
import { activityRules } from './activity-rules.mjs';
import { hasMessages } from './eligibility.mjs';
import { initializeSnapshots, pruneSnapshots, refreshScheduledSnapshots, eligibleWithSnapshot } from './message-snapshot.mjs';
import { createGiveawayQualification } from './giveaway-qualification.mjs';
import { createMemberGiveawayQualification } from './giveaway-members.mjs';
import { createRumbleQualification } from './rumble-qualification.mjs';
import { giveawayTrackCommand, registerGiveaway } from './giveaway-registration.mjs';
import { mayManageActivity, cancelCommand, warnCommand } from './moderator-access.mjs';
import { recordCancellation, removeGiveawayRole } from './moderation-cancellation.mjs';
import { quizParticipantIncidents, giveawayParticipantIncidents, reviewPages } from './participant-review.mjs';
import { assertActivityChannelPolicy } from './channel-policy.mjs';
import { assertUnverifiedCannotView } from './verified-audience.mjs';
import { singleFlight } from './single-flight.mjs';
import { createOwnedGiveaway,ownedListCommand } from './giveaway-owned.mjs';
import { cancelOwnedGiveaway, warnOwnedGiveaway } from './giveaway-store.mjs';
import { freezeAndDrawQuiz, initializeQuizDrawStore, prepareQuizEvent, submitQuizAnswer } from './quiz-store.mjs';
import { assertQuizMessageCommitment, assertQuizStoredResult, quizEventCommitment, quizJoinId } from './quiz-draw.mjs';
import { createScamTemplateCommand, scamTemplateCommand } from '../discord-scam-template-command.mjs';
export { eventTimes } from './time.mjs';

const EPHEMERAL = MessageFlags.Ephemeral;
const DAY = 86400000;
const QUIZ_CLICK_COOLDOWN = 2000;
const snowflake = /^\d{17,20}$/;
const nonceFor = value => createHash('sha256').update(value).digest('hex').slice(0, 24);
const ids = (name, value) => { if (!snowflake.test(value || '')) throw Error(`${name} must be a Discord ID`); return value; };
function moderationReply(target, message) {
  const account = target.username ? `（@${escapeMarkdown(target.username)}）` : '';
  return {content:`**對象：** <@${target.id}>${account}\n${message}`,allowedMentions:{parse:[]}};
}
const command = new SlashCommandBuilder().setName('dailyquiz').setDescription('管理每日答題題目')
  .setDefaultMemberPermissions(0)
  .addSubcommand(s => s.setName('add').setDescription('預先設定指定日期的題目')
    .addStringOption(o => o.setName('date').setDescription('台灣時間日期 YYYY-MM-DD').setRequired(true))
    .addStringOption(o => o.setName('question').setDescription('題目').setMaxLength(500).setRequired(true))
    .addStringOption(o => o.setName('a').setDescription('選項 A').setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName('b').setDescription('選項 B').setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName('c').setDescription('選項 C').setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName('d').setDescription('選項 D').setMaxLength(80).setRequired(true))
    .addStringOption(o => o.setName('correct').setDescription('正確答案').setRequired(true).addChoices(...['A','B','C','D'].map(x => ({ name:x, value:x })))))
  .addSubcommand(s => s.setName('verify').setDescription('下載已結算答題的抽獎驗證紀錄')
    .addStringOption(o => o.setName('date').setDescription('活動開始日期 YYYY-MM-DD（台灣時間）').setRequired(true)));
const reviewCommand = new SlashCommandBuilder().setName('activity-review').setDescription('查看本場參賽者的疑似刷頻統計（僅 MOD）')
  .setDefaultMemberPermissions(0)
  .addStringOption(o => o.setName('activity').setDescription('活動').setRequired(true)
    .addChoices({ name:'每日答題', value:'quiz' }, { name:'Giveaway', value:'giveaway' }))
  .addStringOption(o => o.setName('date').setDescription('活動開始日期 YYYY-MM-DD（台灣時間，選填）'));

export function createDailyModule({ client, sql, incidentSql = sql, env = process.env, now = Date.now, logger = console, privateTestChannelId = null, privateTestStart = null }) {
  const guildId = ids('DAILY_GUILD_ID', env.DAILY_GUILD_ID);
  const channelId = ids('DAILY_CHANNEL_ID', env.DAILY_CHANNEL_ID);
  const modChannelId = ids('DAILY_MOD_CHANNEL_ID', env.DAILY_MOD_CHANNEL_ID);
  if (privateTestChannelId && (privateTestChannelId !== modChannelId || privateTestChannelId !== channelId)) throw Error('DAILY_TEST_CHANNEL_INVALID');
  if (privateTestStart !== null && (!privateTestChannelId || !Number.isFinite(privateTestStart))) throw Error('DAILY_TEST_START_INVALID');
  const groupCategoryId = ids('DAILY_GROUP_CATEGORY_ID', env.DAILY_GROUP_CATEGORY_ID);
  const groupChannelIds = (env.DAILY_GROUP_CHANNEL_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (new Set(groupChannelIds).size !== groupChannelIds.length) throw Error('DAILY_GROUP_CHANNEL_IDS invalid');
  for (const id of groupChannelIds) ids('DAILY_GROUP_CHANNEL_IDS', id);
  const moderatorRoleId = ids('DAILY_MODERATOR_ROLE_ID', env.DAILY_MODERATOR_ROLE_ID);
  const handleScamTemplate = createScamTemplateCommand({sql:incidentSql,guildId,modChannelId,moderatorRoleId,logger});
  const botRoleId = ids('DAILY_BOT_ROLE_ID', env.DAILY_BOT_ROLE_ID);
  const ownedStartDay=env.DAILY_OWNED_GIVEAWAY_START_DAY || null;
  const giveawayBoatId=env.DAILY_GIVEAWAY_BOAT_ID ? ids('DAILY_GIVEAWAY_BOAT_ID',env.DAILY_GIVEAWAY_BOAT_ID) : null;
  if(!giveawayBoatId && !ownedStartDay) throw Error('DAILY_GIVEAWAY_BOAT_ID must be a Discord ID');
  const publicEnabled = env.DAILY_PUBLIC_ACTIVITY_ENABLED === 'true';
  const unverifiedRoleId = publicEnabled ? ids('DAILY_UNVERIFIED_ROLE_ID',env.DAILY_UNVERIFIED_ROLE_ID) : null;
  const verifiedRoleId = publicEnabled && env.DAILY_VERIFIED_ROLE_ID ? ids('DAILY_VERIFIED_ROLE_ID',env.DAILY_VERIFIED_ROLE_ID) : null;
  if(publicEnabled && privateTestChannelId) throw Error('DAILY_PUBLIC_TEST_CONFIGURATION_INVALID');
  const snapshotsEnabled = env.DAILY_SNAPSHOT_ENABLED === 'true';
  const memberGiveawayEnabled = env.DAILY_GIVEAWAY_ENABLED === 'true';
  const fixedResetEnabled = memberGiveawayEnabled && Boolean(env.DAILY_GIVEAWAY_PERSIST_SAFE_START_DAY);
  // New explicit switch avoids reviving an old Rumble deployment setting.
  let rumbleQualification=null;
  if(env.DAILY_RUMBLE_MINUTE_ENABLED === 'true') {
    try {
      if(privateTestChannelId || [moderatorRoleId,botRoleId,unverifiedRoleId,verifiedRoleId].includes(env.DAILY_RUMBLE_ROLE_ID)) throw Error('RUMBLE_ROLE_CONFLICT');
      rumbleQualification=createRumbleQualification({guildId,roleId:env.DAILY_RUMBLE_ROLE_ID,giveawayRoleId:env.DAILY_GIVEAWAY_ROLE_ID,categoryId:groupCategoryId,client,sql,now,unverifiedRoleId});
    } catch(error) {logger.error('DAILY_RUMBLE_CONFIGURATION_FAILED',error);}
  }
  const ownedGiveaway=ownedStartDay ? createOwnedGiveaway({sql,incidentSql,guildId,channelId,modChannelId,moderatorRoleId,unverifiedRoleId,enabledFrom:ownedStartDay,eligible,preflight:guildAndChannel,send,botId:()=>client.user?.id,canOpen:()=>!publicEnabled || (fixedResetEnabled && env.DAILY_OWNED_GIVEAWAY_TRANSITION_CONFIRMED_DAY===ownedStartDay),now,logger}) : null;
  if (memberGiveawayEnabled && env.DAILY_GIVEAWAY_TEST_ENABLED === 'true') throw Error('DAILY_GIVEAWAY_MODES_CONFLICT');
  if (publicEnabled && env.DAILY_GIVEAWAY_TEST_ENABLED === 'true') throw Error('DAILY_PUBLIC_TEST_CONFIGURATION_INVALID');
  const giveawayQualification = memberGiveawayEnabled ? createMemberGiveawayQualification({
    guildId,roleId:env.DAILY_GIVEAWAY_ROLE_ID,boatId:giveawayBoatId,channelId,categoryId:groupCategoryId,client,sql,now,logger,onlyChannelId:privateTestChannelId,unverifiedRoleId,fixedResetFrom:env.DAILY_GIVEAWAY_PERSIST_SAFE_START_DAY,ownedFrom:ownedStartDay,transitionConfirmed:env.DAILY_OWNED_GIVEAWAY_TRANSITION_CONFIRMED_DAY,databaseUrl:env.DATABASE_URL,
  }) : env.DAILY_GIVEAWAY_TEST_ENABLED === 'true' ? createGiveawayQualification({
    guildId, roleId: env.DAILY_GIVEAWAY_ROLE_ID, testerId: env.DAILY_GIVEAWAY_TEST_USER_ID, boatId:giveawayBoatId, testChannelId:modChannelId,
    channelIds: groupChannelIds, categoryId: groupCategoryId, client, sql, now,
    checkEligibility: ({guild,userId,start,end,required}) => eligible(guild,userId,required,end,start),
  }) : null;
  let timer, qualificationTimer, rumbleTimer, qualificationPending=false, rumblePending=false, ticking = false, lastSnapshotPruneDay = null, lastGiveawayBlockedNotice = 0;
  const checkAudience=singleFlight(assertUnverifiedCannotView);
  const locks = new Map();
  const quizClicks = new Map();
  async function locked(key, task) {
    const previous = locks.get(key) || Promise.resolve();
    let release;
    const next = new Promise(resolve => { release = resolve; });
    locks.set(key, next);
    await previous;
    try { return await task(); }
    finally { release(); if (locks.get(key) === next) locks.delete(key); }
  }
  async function initialize() {
    await sql`CREATE TABLE IF NOT EXISTS daily_quiz_questions (day text PRIMARY KEY, question text NOT NULL, options jsonb NOT NULL, correct text NOT NULL, created_by text NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS daily_events (day text NOT NULL, kind text NOT NULL, question text, options jsonb, correct text, message_id text, result jsonb, result_message_id text, PRIMARY KEY(day, kind))`;
    await sql`ALTER TABLE daily_events ADD COLUMN IF NOT EXISTS mod_result_message_id text`;
    await sql`ALTER TABLE daily_events ADD COLUMN IF NOT EXISTS mod_notice jsonb`;
    await sql`ALTER TABLE daily_events ADD COLUMN IF NOT EXISTS review_notice jsonb`;
    await sql`ALTER TABLE daily_events ADD COLUMN IF NOT EXISTS settling boolean NOT NULL DEFAULT false`;
    await initializeQuizDrawStore(sql);
    await sql`CREATE TABLE IF NOT EXISTS daily_review_notice_pages (day text NOT NULL, kind text NOT NULL, page integer NOT NULL, message_id text NOT NULL, PRIMARY KEY(day,kind,page))`;
    await sql`CREATE TABLE IF NOT EXISTS daily_mod_notice_pages (day text NOT NULL, kind text NOT NULL, page integer NOT NULL, message_id text NOT NULL, PRIMARY KEY(day,kind,page))`;
    await sql`CREATE TABLE IF NOT EXISTS daily_settings (key text PRIMARY KEY, value text NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS daily_disqualifications (day text NOT NULL, kind text NOT NULL, user_id text NOT NULL, moderator_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(day,kind,user_id))`;
    await sql`INSERT INTO daily_settings(key,value) VALUES ('mod_notice_start_day',${dateKey(now()-DAY)}) ON CONFLICT(key) DO NOTHING`;
    await sql`CREATE TABLE IF NOT EXISTS daily_entries (day text NOT NULL, kind text NOT NULL, user_id text NOT NULL, answer text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(day, kind, user_id), FOREIGN KEY(day,kind) REFERENCES daily_events(day,kind))`;
    await sql`CREATE TABLE IF NOT EXISTS daily_quiz_bank (id text PRIMARY KEY, question text NOT NULL, options jsonb NOT NULL, correct text NOT NULL, assigned_day text UNIQUE)`;
    if (snapshotsEnabled) await initializeSnapshots(sql);
    const bankFiles = ['pokemon-question-bank.json', 'anime-question-bank.json'];
    const banks = await Promise.all(bankFiles.map(async file =>
      JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'))
    ));
    if (banks.some(bank => !Array.isArray(bank) || !bank.length)) throw Error('DAILY_QUESTION_BANK_INVALID');
    const bank = banks.flat();
    if (bank.some(q => !q.id || !q.question || !Array.isArray(q.options) || q.options.length !== 4 || !['A','B','C','D'].includes(q.correct)) ||
        new Set(bank.map(q => q.id)).size !== bank.length) throw Error('DAILY_QUESTION_BANK_INVALID');
    await sql`INSERT INTO daily_quiz_bank(id,question,options,correct) SELECT id,question,options,correct FROM jsonb_to_recordset(${JSON.stringify(bank)}::jsonb) AS item(id text,question text,options jsonb,correct text) ON CONFLICT(id) DO NOTHING`;
    const [remaining] = await sql`
      SELECT count(*) FILTER (WHERE b.id LIKE 'pokemon-%')::integer AS pokemon,
             count(*) FILTER (WHERE b.id LIKE 'digimon-%')::integer AS digimon,
             count(*) FILTER (WHERE b.id LIKE 'dragon-ball-%')::integer AS dragon_ball,
             count(*) FILTER (WHERE b.id LIKE 'one-piece-%')::integer AS one_piece
      FROM daily_quiz_bank b
      WHERE b.assigned_day IS NULL
        AND NOT EXISTS (SELECT 1 FROM daily_events e WHERE e.kind='quiz' AND e.question=b.question)
    `;
    logger.info('DAILY_QUIZ_BANK_REMAINING', remaining);
  }
  async function guildAndChannel() {
    const guild = await client.guilds.fetch(guildId);
    const channel = await guild.channels.fetch(channelId);
    const modChannel = await guild.channels.fetch(modChannelId);
    if (!channel || channel.type !== ChannelType.GuildText) throw Error('DAILY_CHANNEL_INVALID');
    if (!modChannel || modChannel.type !== ChannelType.GuildText) throw Error('DAILY_MOD_CHANNEL_INVALID');
    if (!modChannel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory])) throw Error('DAILY_MOD_CHANNEL_PERMISSIONS_MISSING');
    if (!channel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory])) throw Error('DAILY_CHANNEL_PERMISSIONS_MISSING');
    if (publicEnabled) await guild.roles.fetch();
    assertActivityChannelPolicy({guild,channel,modChannel,moderatorRoleId,botRoleId,botId:client.user.id,boatId:giveawayBoatId,publicEnabled,unverifiedRoleId,verifiedRoleId,testUserId:privateTestChannelId && giveawayQualification ? env.DAILY_GIVEAWAY_TEST_USER_ID : null});
    if (verifiedRoleId) await checkAudience({guild,channel,unverifiedRoleId,verifiedRoleId});
    return { guild, channel, modChannel };
  }
  // Reconstruct counts from the actual message history at admission, so reconnects
  // do not silently lose messages. Never store or inspect message contents.
  async function eligible(guild, userId, required, time, start) {
    const args={guild,categoryId:groupCategoryId,userId,start:privateTestStart === null ? start : Math.max(start,privateTestStart),end:time,required,onlyChannelId:privateTestChannelId};
    if (snapshotsEnabled) return eligibleWithSnapshot({...args,sql,day:dateKey(start)});
    return hasMessages(args);
  }
  function joinButton(event, disabled = false) {
    return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(quizJoinId(event.day,quizEventCommitment(event))).setLabel('參加答題').setStyle(ButtonStyle.Primary).setDisabled(disabled))];
  }
  function answerButtons(day, userId, messageId) {
    const labels = ['A','B','C','D'];
    return [new ActionRowBuilder().addComponents(...labels.map((label, i) => new ButtonBuilder()
      .setCustomId(`daily:quiz:${day}:answer:${userId}:${messageId}:${label}`)
      .setLabel(label).setStyle(i === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)))];
  }
  function content(event) {
    if (event.day >= '2026-11-24') return `📝 **每日答題**\n${activityRules(event.day,'quiz')}\n----------\n**題目：**${event.question}`;
    return `📝 **每日答題**\n${activityRules(event.day,'quiz')}\n\n**題目：**${event.question}\n點選「參加答題」並通過資格驗證後，選項會僅對你顯示。`;
  }
  async function send(channel, payload, key) {
    // Recover a successful Discord send if the process stopped before its ID
    // reached PostgreSQL. Discord nonce deduplication alone only lasts minutes.
    const day = key.split(':').at(-1);
    const since = midnight(day) - DAY;
    let before;
    for (let pageNo = 0; ; pageNo++) {
      if (pageNo >= 100) throw Error('DAILY_MESSAGE_RECOVERY_LIMIT');
      const page = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      const match = [...page.values()].find(m => m.author?.id === client.user.id && m.content === payload.content);
      if (match) return match;
      if (page.size < 100 || Math.min(...[...page.values()].map(m => m.createdTimestamp)) < since) break;
      before = page.last().id;
    }
    return channel.send({ ...payload, nonce: nonceFor(key), enforceNonce: true, allowedMentions: payload.allowedMentions || { parse: [] } });
  }
  async function open(day, kind, channel) {
    let [event] = await sql`SELECT * FROM daily_events WHERE day=${day} AND kind=${kind}`;
    if (!event) {
      let [q] = await sql`SELECT * FROM daily_quiz_questions WHERE day=${day}`;
      if (!q) {
        [q] = await sql`SELECT * FROM daily_quiz_bank WHERE assigned_day=${day}`;
        if (!q) {
          try {
            [q] = await sql`UPDATE daily_quiz_bank SET assigned_day=${day} WHERE id=(SELECT id FROM daily_quiz_bank b WHERE b.assigned_day IS NULL AND NOT EXISTS (SELECT 1 FROM daily_events e WHERE e.kind='quiz' AND e.question=b.question) ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
          } catch (error) {
            if (error.code !== '23505') throw error;
            [q] = await sql`SELECT * FROM daily_quiz_bank WHERE assigned_day=${day}`;
          }
        }
      }
      if (!q) {
        // Same nonce avoids repeated notifications while Discord's deduplication window applies.
        await sql`INSERT INTO daily_events(day,kind,result) VALUES (${day}, 'missing', '{"missing":true}'::jsonb) ON CONFLICT DO NOTHING`;
        const [notice] = await sql`SELECT message_id FROM daily_events WHERE day=${day} AND kind='missing'`;
        if (!notice.message_id) {
          const msg = await send(channel, { content: `<@&${moderatorRoleId}> ${day} 沒有預先設定答題題目，已跳過。`, allowedMentions: { roles: [moderatorRoleId] } }, `missing:${day}`);
          await sql`UPDATE daily_events SET message_id=${msg.id} WHERE day=${day} AND kind='missing'`;
        }
        return;
      }
      event = await prepareQuizEvent(sql,{day,question:q.question,options:q.options,correct:q.correct});
    }
    if (!event.message_id) {
      const message = await send(channel, { content: content(event), components: joinButton(event) }, `open:${kind}:${day}`);
      assertQuizMessageCommitment(message,event);
      await sql`UPDATE daily_events SET message_id=${message.id} WHERE day=${day} AND kind=${kind} AND message_id IS NULL`;
    }
  }
  async function close(event, channel) {
    let original;
    if (!event.result && quizEventCommitment(event)) {
      if (!event.message_id) throw Error('QUIZ_DRAW_NOT_PUBLISHED');
      original = await channel.messages.fetch(event.message_id);
      if (original.id!==event.message_id || original.author?.id!==client.user.id) throw Error('QUIZ_DRAW_MESSAGE_MISMATCH');
      assertQuizMessageCommitment(original,event);
    }
    event=await freezeAndDrawQuiz(sql,event);
    if (!event.result_message_id) {
      const title = '每日答題';
      const winners = event.result.winners.map(id => `<@${id}>`).join('、') || '無';
      const answer = `\n正確答案：${event.correct}．${event.options['ABCD'.indexOf(event.correct)]}`;
      const msg = await send(channel, { content: `🏆 **${event.day} ${title}結果**${answer}\n得獎者：${winners}\n獎項：每人 2U；未產生名額：${2-event.result.winners.length}。請等待 MOD 發放。` }, `result:${event.kind}:${event.day}`);
      await sql`UPDATE daily_events SET result_message_id=${msg.id} WHERE day=${event.day} AND kind=${event.kind} AND result_message_id IS NULL`;
    }
    if (event.message_id) {
      const message = original || await channel.messages.fetch(event.message_id);
      await message.edit({ components: joinButton(event, true) });
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      // This does not depend on Discord availability or activity days. Only a
      // successful transaction suppresses retries until the next Taiwan day.
      if (snapshotsEnabled) {
        const pruneTime = now(), today = dateKey(pruneTime);
        if (today !== lastSnapshotPruneDay) {
          try { await pruneSnapshots(sql,pruneTime); lastSnapshotPruneDay = today; }
          catch (error) { logger.error('DAILY_SNAPSHOT_RETENTION_FAILED',error); }
        }
      }
      const { guild, channel, modChannel } = await guildAndChannel();
      const time = now();
      if(ownedGiveaway) {
        try { await ownedGiveaway.tick({channel,modChannel}); }
        catch(error) {logger.error('DAILY_OWNED_GIVEAWAY_TICK_FAILED',error);}
      }
      for (const event of await sql`SELECT * FROM daily_events WHERE kind = 'quiz' AND (result_message_id IS NULL OR result IS NULL)` ) {
        if (time >= eventTimes(event.day,event.kind).end) {
          try { await locked(`${event.kind}:${event.day}`, () => close(event,channel)); }
          catch(error) { logger.error('DAILY_QUIZ_CLOSE_FAILED',event.day,error); }
        }
      }
      for (const day of [dateKey(time-DAY),dateKey(time)]) for (const kind of ['quiz']) {
        if (!isActivityDay(day)) continue;
        const { start,end } = eventTimes(day,kind);
        if (time >= start && time < end) await open(day,kind,channel);
      }
      // Settlement and reports must not wait behind an hourly history scan.
      if (giveawayQualification && !fixedResetEnabled && !(ownedStartDay && dateKey(now())>=ownedStartDay)) {
        try { await locked('giveaway:qualification', () => giveawayQualification.tick()); }
        catch (error) { logger.error('DAILY_GIVEAWAY_QUALIFICATION_FAILED', error); }
      }
      if (snapshotsEnabled) {
        try { await refreshScheduledSnapshots({guild,sql,categoryId:groupCategoryId,now:now(),onlyChannelId:privateTestChannelId}); }
        catch(error) { logger.error('DAILY_SNAPSHOT_UPDATE_FAILED',error); }
      }
    } catch (error) { logger.error('DAILY_TICK_FAILED', error); }
    finally { ticking = false; }
  }
  async function handle(interaction) {
    if (interaction.guildId !== guildId) return;
    if (interaction.isChatInputCommand() && interaction.commandName === 'scam-template') return handleScamTemplate(interaction);
    if (ownedGiveaway && await ownedGiveaway.handle(interaction)) return;
    if (interaction.isChatInputCommand() && interaction.commandName==='giveaway-list' && ownedGiveaway) {
      if(!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) return interaction.reply({content:'僅限 MOD 在私人管理頻道查詢。',flags:EPHEMERAL});
      await interaction.deferReply({flags:EPHEMERAL});
      const day=interaction.options.getString('date',true);
      if(!isActivityDay(day) || day<ownedStartDay) return interaction.editReply('日期無效或不在自有 Giveaway 的範圍。');
      const [event]=await sql`SELECT day,state,result FROM daily_owned_giveaways WHERE day=${day}`;
      if(!event) return interaction.editReply('查無這一天的自有 Giveaway。');
      const rows=await sql`SELECT user_id,entered_at,cancelled_by,warned_at FROM daily_owned_giveaway_entries WHERE day=${day} ORDER BY user_id`;
      const pages=[`**${day} Giveaway 報名紀錄**`];
      for(const row of rows) {
        const line=`<@${row.user_id}>（${row.user_id}）：${row.cancelled_by?'MOD 已取消':row.entered_at?'已報名':row.warned_at?'警告後待重新報名':'未報名'}`;
        if(pages.at(-1).length+line.length+1>1800) pages.push(`**${day} Giveaway 報名紀錄（續）**`);
        pages[pages.length-1]+=`\n${line}`;
      }
      if(!rows.length) pages[0]+='\n目前沒有報名紀錄。';
      const files=event.result ? [new AttachmentBuilder(Buffer.from(JSON.stringify(event.result,null,2),'utf8'),{name:`giveaway-${day}-verification.json`})] : [];
      await interaction.editReply({content:pages[0],files,allowedMentions:{parse:[]}});
      for(const content of pages.slice(1)) await interaction.followUp({content,flags:EPHEMERAL,allowedMentions:{parse:[]}});
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'warn') {
      if (!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) return interaction.reply({content:'僅限 MOD 在私人管理頻道使用。',flags:EPHEMERAL});
      const target = interaction.options.getUser('user',true);
      const respond = message=>interaction.editReply(moderationReply(target,message));
      if (!ownedGiveaway || !fixedResetEnabled) return interaction.reply({...moderationReply(target,'本伺服器尚未啟用可重新報名的 Giveaway 警告。'),flags:EPHEMERAL});
      if (target.bot) return interaction.reply({...moderationReply(target,'請選擇一位成員。'),flags:EPHEMERAL});
      await interaction.deferReply({flags:EPHEMERAL});
      try {
        return await locked('giveaway:qualification',async()=>{
          const time = now();
          const day = [dateKey(time-DAY),dateKey(time)].find(d=>d>=ownedStartDay && isActivityDay(d) &&
            time>=eventTimes(d,'giveaway').start && time<eventTimes(d,'giveaway').end);
          if (!day) return respond('目前沒有進行中的 Giveaway。');
          const result = await warnOwnedGiveaway(sql,{day,userId:target.id,moderatorId:interaction.user.id,warningId:interaction.id});
          if (!result.active) return respond('目前沒有已發布且仍接受報名的 Giveaway。');
          if (!result.warned) return respond('這名成員已被取消本場資格，或已有相同或更新的警告紀錄。');
          let roleNotice = '已收回 Giveaway 資格身分組。';
          try {
            const guild = await client.guilds.fetch(guildId);
            await removeGiveawayRole({guild,roleId:env.DAILY_GIVEAWAY_ROLE_ID,targetId:target.id,reason:'MOD reset Giveaway message eligibility'});
          } catch(error) {
            logger.error('DAILY_WARN_ROLE_REMOVE_FAILED',error);
            roleNotice = '身分組收回未確認，背景資格檢查會重試。';
          }
          return respond(`已警告並移除本場報名，Giveaway 發言重新從 0 計算。重新累積 20 則後，可再報名同一場。${roleNotice}`);
        });
      } catch(error) {
        logger.error('DAILY_WARN_FAILED',error);
        return respond('無法確認 Giveaway 警告結果，請先查閱本場報名名單。');
      }
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'cancel') {
      const settings = {guildId,modChannelId,moderatorRoleId};
      if (!mayManageActivity(interaction,settings)) return interaction.reply({content:'僅限 MOD 在私人管理頻道使用。',flags:EPHEMERAL});
      const target = interaction.options.getUser('user',true);
      const targetId = target.id;
      const respond = message=>interaction.editReply(moderationReply(target,message));
      const activity = interaction.options.getString('activity',true);
      if (!['quiz','giveaway'].includes(activity)) return interaction.reply({...moderationReply(target,'活動選項無效。'),flags:EPHEMERAL});
      const ownedActive=activity==='giveaway' && ownedGiveaway && dateKey(now())>=ownedStartDay;
      if (activity === 'giveaway' && !giveawayQualification && !ownedActive) return interaction.reply({...moderationReply(target,'Giveaway 資格功能尚未啟用，無法取消該活動資格。'),flags:EPHEMERAL});
      if (giveawayQualification && !memberGiveawayEnabled && targetId !== env.DAILY_GIVEAWAY_TEST_USER_ID) return interaction.reply({...moderationReply(target,'目前僅能取消指定測試者；正式功能尚未啟用。'),flags:EPHEMERAL});
      await interaction.deferReply({flags:EPHEMERAL});
      try {
        const time = now();
        const activeDay = [dateKey(time-DAY),dateKey(time)].find(d => isActivityDay(d) && time >= eventTimes(d,activity).start && time < eventTimes(d,activity).end);
        if (!activeDay) return respond('目前沒有進行中的活動，無法取消資格。');
        if(ownedActive && activeDay>=ownedStartDay) {
          return await locked('giveaway:qualification',async()=>{
            const row=await cancelOwnedGiveaway(sql,{day:activeDay,userId:targetId,moderatorId:interaction.user.id});
            if(!row?.active) return respond('目前沒有可取消的 Giveaway 場次。');
            let roleNotice='';
            if(memberGiveawayEnabled) {
              try {const guild=await client.guilds.fetch(guildId);await removeGiveawayRole({guild,roleId:env.DAILY_GIVEAWAY_ROLE_ID,targetId});}
              catch(error) {logger.error('DAILY_CANCEL_ROLE_REMOVE_FAILED',error);roleNotice=' 身分組未能確認收回，請通知 MOD 檢查；本場報名仍已取消。';}
            }
            return respond(`已取消 ${activeDay} 這場 Giveaway 的參賽資格，且保留稽核紀錄；不影響每日答題。${roleNotice}`);
          });
        }
        const result = await locked('giveaway:qualification', () => locked(`quiz:${activeDay}`, async () => {
          const current = now();
          if (current < eventTimes(activeDay,activity).start || current >= eventTimes(activeDay,activity).end) throw Error('DAILY_CANCEL_ACTIVITY_EXPIRED');
          const {guild} = await guildAndChannel();
          const recorded = await recordCancellation({interaction,settings,targetId,activity,sql,now});
          if (activity === 'giveaway') {
            await removeGiveawayRole({guild,roleId:env.DAILY_GIVEAWAY_ROLE_ID,targetId});
          }
          return recorded;
        }));
        if (activity === 'quiz') return respond(`已取消 ${result.day} 這場每日答題資格；不影響 Giveaway。`);
        return respond(`已取消 ${result.day} 這場 Giveaway 資格並移除資格身分組；不影響每日答題。請在 Giveaway Boat 確認報名狀態；此指令無法自動讀取名單。`);
      } catch (error) {
        logger.error('DAILY_CANCEL_FAILED',error);
        return respond('取消未能完整確認。若取消紀錄已寫入會保留，請檢查資格身分組及報名狀態後重試。');
      }
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'giveaway-track' && giveawayQualification) {
      if (!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) return interaction.reply({content:'僅限 MOD 在私人管理頻道使用。',flags:EPHEMERAL});
      if(ownedStartDay && dateKey(now())>=ownedStartDay) return interaction.reply({content:'目前由自家 Bot 管理 Giveaway，無須登記外部抽獎。',flags:EPHEMERAL});
      await interaction.deferReply({flags:EPHEMERAL});
      try {
        const {guild} = await guildAndChannel();
        const day = interaction.options.getString('date',true);
        await registerGiveaway({guild,channelId,boatId:giveawayBoatId,day,messageId:interaction.options.getString('message-id',true),sql});
        return interaction.editReply(`已登記 ${day} 的私人測試抽獎；確認開獎後才會重置資格，完整參賽名單需在 Giveaway Boat 手動查看。`);
      } catch (error) { logger.error('DAILY_GIVEAWAY_REGISTRATION_FAILED',error); return interaction.editReply('登記失敗：請確認日期、訊息 ID 與測試頻道，且該日期沒有登記其他場次。'); }
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'activity-review') {
      if (!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) return interaction.reply({content:'僅限 MOD 在私人管理頻道使用。',flags:EPHEMERAL});
      const activity=interaction.options.getString('activity',true);
      if(!['quiz','giveaway'].includes(activity)) return interaction.reply({content:'活動選項無效。',flags:EPHEMERAL});
      if(activity==='giveaway' && (!ownedGiveaway || dateKey(now())<ownedStartDay)) return interaction.reply({content:'目前尚未啟用自家 Giveaway 名單。',flags:EPHEMERAL});
      await interaction.deferReply({flags:EPHEMERAL});
      const time=now();
      const requestedDay=interaction.options.getString('date');
      if (requestedDay && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDay) || !Number.isFinite(midnight(requestedDay)) || dateKey(midnight(requestedDay))!==requestedDay || !isActivityDay(requestedDay) || eventTimes(requestedDay,activity).start>time)) return interaction.editReply('日期無效或活動尚未開始。');
      const day=requestedDay || [dateKey(time-DAY),dateKey(time)].find(d => isActivityDay(d) && time >= eventTimes(d,activity).start && time < eventTimes(d,activity).end);
      if (!day) return interaction.editReply('目前沒有進行中的活動；可指定過去的活動開始日期查詢。');
      try {
        const [event]=activity==='quiz' ? await sql`SELECT message_id,result FROM daily_events WHERE day=${day} AND kind='quiz'`
          : await sql`SELECT message_id,state FROM daily_owned_giveaways WHERE day=${day}`;
        if(!event?.message_id) return interaction.editReply('找不到該日的活動紀錄。');
        const params={guildId,day,start:eventTimes(day,activity).start,end:Math.min(time,eventTimes(day,activity).end),incidentSql};
        const rows=activity==='quiz' ? await quizParticipantIncidents(sql,params) : await giveawayParticipantIncidents(sql,params);
        const pages=reviewPages(day,rows,Math.min(time,eventTimes(day,activity).end),activity==='quiz'?'每日答題':'Giveaway');
        await interaction.editReply({content:pages[0],allowedMentions:{parse:[]}});
        for (const content of pages.slice(1)) await interaction.followUp({content,flags:EPHEMERAL,allowedMentions:{parse:[]}});
      } catch (error) { logger.error('DAILY_REVIEW_FAILED',error); return interaction.editReply('無法取得參賽者或刷頻紀錄，請檢查資料庫。'); }
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'dailyquiz') {
      if (!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) return interaction.reply({content:'僅限 MOD 在私人管理頻道設定題目。',flags:EPHEMERAL});
      const opts = interaction.options, day = opts.getString('date',true);
      if(opts.getSubcommand()==='verify') {
        if(!isActivityDay(day)||now()<eventTimes(day,'quiz').end) return interaction.reply({content:'日期無效或活動尚未截止。',flags:EPHEMERAL});
        await interaction.deferReply({flags:EPHEMERAL});
        try {
          const [event]=await sql`SELECT day,correct,result,draw_config FROM daily_events WHERE day=${day} AND kind='quiz'`;
          if(!event?.result) return interaction.editReply('查無已結算的每日答題紀錄。');
          assertQuizStoredResult(event);
          const proof=event.result.draw;
          if(!proof) return interaction.editReply('本場使用原有亂數機制，沒有可重算的種子紀錄。');
          const file=new AttachmentBuilder(Buffer.from(JSON.stringify(proof,null,2),'utf8'),{name:`quiz-${day}-verification.json`});
          return interaction.editReply({content:`**${day} 每日答題抽獎驗證**\n已提交 ${proof.answers.length} 人、答對 ${proof.candidates.length} 人、中獎 ${proof.winners.length} 人。附件保留種子、承諾值、原始答題與合格抽獎名單，可供重新計算。`,files:[file],allowedMentions:{parse:[]}});
        } catch(error) {
          logger.error('DAILY_QUIZ_VERIFY_FAILED',error.code||error.message);
          return interaction.editReply('無法通過抽獎紀錄驗證，請檢查服務紀錄。');
        }
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(midnight(day)) || dateKey(midnight(day)) !== day || !isActivityDay(day) || now() >= eventTimes(day,'quiz').start)
        return interaction.reply({content:'日期無效、為週末，或該日期的出題時間已到。',flags:EPHEMERAL});
      const options = ['a','b','c','d'].map(k => opts.getString(k,true));
      await sql`INSERT INTO daily_quiz_questions(day,question,options,correct,created_by) VALUES (${day},${opts.getString('question',true)},${JSON.stringify(options)}::jsonb,${opts.getString('correct',true)},${interaction.user.id}) ON CONFLICT(day) DO UPDATE SET question=excluded.question,options=excluded.options,correct=excluded.correct,created_by=excluded.created_by`;
      return interaction.reply({content:`已設定 ${day} 的每日題目，正確答案不會公開。`,flags:EPHEMERAL});
    }
    if (!interaction.isButton() || !interaction.customId.startsWith('daily:')) return;
    const [,kind,day,action,ownerId,sourceId,answer] = interaction.customId.split(':');
    if (kind !== 'quiz' || interaction.channelId !== channelId) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(midnight(day)) || dateKey(midnight(day)) !== day || !['join','answer'].includes(action)) return interaction.reply({content:'此答題按鈕已過期或無效，請使用當前活動貼文。',flags:EPHEMERAL});
    if (action==='join' && (sourceId!==undefined || (ownerId!==undefined&&!/^[a-f0-9]{64}$/.test(ownerId)))) return interaction.reply({content:'此答題按鈕已過期或無效，請使用當前活動貼文。',flags:EPHEMERAL});
    if (action === 'answer' && (ownerId !== interaction.user.id || !snowflake.test(sourceId || '') || !['A','B','C','D'].includes(answer))) return interaction.reply({content:'這個選項不屬於你的答題畫面。',flags:EPHEMERAL});
    const key = `${interaction.user.id}:${interaction.message.id}`;
    if ((quizClicks.get(key) ?? 0) > now()) return interaction.deferUpdate();
    quizClicks.set(key, Infinity);
    try {
      return await handleQuizClick(interaction, {kind,day,action,sourceId,answer,joinCommitment:action==='join'?(ownerId??null):null});
    } finally {
      // Keep the guard briefly after the reply to absorb clicks already in transit.
      const expiresAt = now() + QUIZ_CLICK_COOLDOWN;
      quizClicks.set(key, expiresAt);
      setTimeout(() => {
        if (quizClicks.get(key) === expiresAt) quizClicks.delete(key);
      }, QUIZ_CLICK_COOLDOWN).unref();
    }
  }
  async function handleQuizClick(interaction, {kind,day,action,sourceId,answer,joinCommitment}) {
    if (action === 'answer') await interaction.deferUpdate();
    else await interaction.deferReply({flags:EPHEMERAL});
    const time = now(), {start,end} = eventTimes(day,kind);
    if (time < start || time >= end) return interaction.editReply({content:'這場活動尚未開始或已截止。',components:[]});
    const [event] = await sql`SELECT message_id,result,question,options,draw_config FROM daily_events WHERE day=${day} AND kind=${kind}`;
    if (!event || event.result || event.message_id !== (action === 'join' ? interaction.message.id : sourceId)) return interaction.editReply({content:'活動已結束或無法確認，請聯絡 MOD。',components:[]});
    const [existing] = await sql`SELECT 1 FROM daily_entries WHERE day=${day} AND kind=${kind} AND user_id=${interaction.user.id}`;
    if (existing) return interaction.editReply({content:'你已經回答過，答案不能修改。',components:[]});
    try {
      const commitment=quizEventCommitment({...event,day});
      if(action==='join' && joinCommitment!==commitment) return interaction.editReply({content:'無法確認本場活動的抽獎承諾，請聯絡 MOD。',components:[]});
      if (publicEnabled) await guildAndChannel();
      const verified = async () => {
        if (!publicEnabled) return true;
        const member = await interaction.guild.members.fetch({user:interaction.user.id,force:true});
        if (!member.roles?.cache) throw Error('DAILY_MEMBER_ROLES_UNAVAILABLE');
        return !member.roles.cache.has(unverifiedRoleId);
      };
      if (!await verified()) return interaction.editReply({content:'目前尚未完成伺服器驗證，無法參加活動。',components:[]});
      const [disqualified] = await sql`SELECT 1 FROM daily_disqualifications WHERE day=${day} AND kind=${kind} AND user_id=${interaction.user.id}`;
      if (disqualified) return interaction.editReply({content:'本場參賽資格已被取消，請聯絡 MOD。',components:[]});
      if (!await eligible(interaction.guild,interaction.user.id,10,time,start)) return interaction.editReply({content:'目前尚未達到本場答題的發言門檻。',components:[]});
      if (action === 'join') {
        if (now() >= end) return interaction.editReply({content:'活動已截止。',components:[]});
        if (!await verified()) return interaction.editReply({content:'目前尚未完成伺服器驗證，無法參加活動。',components:[]});
        if (!Array.isArray(event.options) || event.options.length !== 4 || event.options.some(x => typeof x !== 'string')) throw Error('DAILY_QUIZ_OPTIONS_INVALID');
        return interaction.editReply({content:`**${event.question}**\n${event.options.map((x,i)=>`${'ABCD'[i]}. ${x}`).join('\n')}\n\n選擇後立即送出，無法更改。`,components:answerButtons(day,interaction.user.id,event.message_id)});
      }
      return await locked(`${kind}:${day}`, async () => {
        if (now() >= end) return interaction.editReply({content:'活動已截止。',components:[]});
        if (!await verified()) return interaction.editReply({content:'目前尚未完成伺服器驗證，無法參加活動。',components:[]});
        const added=await submitQuizAnswer(sql,{day,kind,userId:interaction.user.id,answer,end});
        return interaction.editReply({content:added ? `已提交答案 ${answer}，本場不能修改。` : '你已回答、資格已取消或活動已結束。',components:[]});
      });
    } catch (error) { logger.error('DAILY_ELIGIBILITY_FAILED',error); return interaction.editReply({content:'目前無法驗證發言資格，請稍後重試或聯絡 MOD。',components:[]}); }
  }
  function scheduleFixedQualification() {
    if(!fixedResetEnabled || qualificationPending) return;
    qualificationPending=true;
    void (async()=>{
      await guildAndChannel();
      await locked('giveaway:qualification',()=>giveawayQualification.tick());
    })().catch(async error=>{
      logger.error('DAILY_GIVEAWAY_QUALIFICATION_FAILED',error);
      if((['DAILY_GIVEAWAY_PRIOR_DRAW_UNCONFIRMED','DAILY_GIVEAWAY_RESET_NEEDS_REVIEW','DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN','DAILY_GIVEAWAY_RESET_LOCK_LOST','DAILY_GIVEAWAY_RESET_OWNERSHIP_LOST','DAILY_GIVEAWAY_RESET_LOCK_CONFIG_INVALID','DAILY_GIVEAWAY_RESET_DAY_CHANGED'].includes(error.message) || error.message.startsWith('DAILY_MEMBER_SCAN_INCOMPLETE')) && now()-lastGiveawayBlockedNotice>=3600000) {
        try {
          const guild=await client.guilds.fetch(guildId);
          const modChannel=await guild.channels.fetch(modChannelId);
          const detail=['DAILY_GIVEAWAY_RESET_NEEDS_REVIEW','DAILY_GIVEAWAY_RESET_ACTION_UNCERTAIN','DAILY_GIVEAWAY_RESET_LOCK_LOST','DAILY_GIVEAWAY_RESET_OWNERSHIP_LOST','DAILY_GIVEAWAY_RESET_LOCK_CONFIG_INVALID','DAILY_GIVEAWAY_RESET_DAY_CHANGED'].includes(error.message)
            ? 'Giveaway 資格身分組重置未完成，可能曾在重置途中重啟；已暫停發放新資格，請檢查日誌及尚未完成的 Discord 請求，再由技術人員核對處理。'
            : error.message.startsWith('DAILY_MEMBER_SCAN_INCOMPLETE')
              ? '伺服器成員清單核對未完成，活動與資格處理可能暫停；請檢查成員掃描日誌。'
              : '無法確認前一場 Giveaway 已開獎；暫停收回舊資格和發放新資格，請核對並登記場次。';
          await modChannel.send({content:`<@&${moderatorRoleId}> ${detail}`,allowedMentions:{roles:[moderatorRoleId]}});
          lastGiveawayBlockedNotice=now();
        } catch(noticeError) { logger.error('DAILY_GIVEAWAY_BLOCK_NOTICE_FAILED',noticeError); }
      }
    })
      .finally(()=>{qualificationPending=false;});
  }
  function scheduleRumbleQualification() {
    if(!rumbleQualification || rumblePending) return;
    rumblePending=true;
    void rumbleQualification.tick().catch(error=>logger.error('DAILY_RUMBLE_QUALIFICATION_FAILED',error)).finally(()=>{rumblePending=false;});
  }
  const commands = [command, reviewCommand, cancelCommand, scamTemplateCommand];
  if (giveawayQualification) commands.push(giveawayTrackCommand);
  if (ownedGiveaway) commands.push(ownedListCommand);
  if (ownedGiveaway && fixedResetEnabled) commands.push(warnCommand);
  return { guildId, commands:commands.map(item=>item.toJSON()), handle, tick, initialize, async start() { await initialize(); if (giveawayQualification) await giveawayQualification.initialize(); if(ownedGiveaway) await ownedGiveaway.initialize(); if(rumbleQualification) {try {await rumbleQualification.initialize();} catch(error) {logger.error('DAILY_RUMBLE_INITIALIZE_FAILED',error);rumbleQualification=null;}} scheduleFixedQualification(); scheduleRumbleQualification(); await tick(); timer = setInterval(tick, 30000); if(fixedResetEnabled) qualificationTimer=setInterval(scheduleFixedQualification,30000); if(rumbleQualification) rumbleTimer=setInterval(scheduleRumbleQualification,30000); }, stop() { clearInterval(timer); clearInterval(qualificationTimer); clearInterval(rumbleTimer); } };
}
