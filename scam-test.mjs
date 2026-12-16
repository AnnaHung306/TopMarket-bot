import assert from 'node:assert/strict';
import { classifyScamTest, createScamTestHandler, createScamUpdateHandler } from './discord-scam-test.mjs';
import { createLinkChecker, splitLinks } from './discord-link-check.mjs';
import { isRestrictedVerifiedLink } from './discord-verified-link-policy.mjs';
import { PermissionFlagsBits } from 'discord.js';
import { createScamChannelScope } from './discord-channel-scope.mjs';
const verifiedMember = (ids, admin = false) => ({ roles: { cache: new Map(ids.map(id => [id, true])) }, permissions: { has: bit => admin && bit === PermissionFlagsBits.Administrator } });
const base = { id: '1580079908476944384', guildId: '1541304826674155550', channelId: '1572821315507855430', author: { id: '123', username: 'chienen', bot: false }, member: verifiedMember([]) };
const mintScam = 'We are excited to announce a new, free Mint opportunity in partnership with OpenSea!\n🚀Members of this server are invited to participate.\nTo secure your spot, please visit the official minting page: [MINT HERE](http://openn02.unaux.com/)\nWe encourage you to participate soon, as selection is limited.';
const scope = createScamChannelScope({ communityEnabled: true });
const role = { id: '1547133122343084043' };
const scoped = { ...base, channelId: 'post', guild: { roles: { cache: new Map([[role.id, role]]) } }, channel: { isTextBased: () => true, isThread: () => false, permissionsFor: () => ({ has: bits => bits.includes(PermissionFlagsBits.ViewChannel) && bits.includes(PermissionFlagsBits.SendMessages) }) } };
assert.equal(scope(scoped), true);
assert.equal(scope({ ...scoped, channelId: 'suggestions' }), true);
assert.equal(scope({ ...scoped, channel: { ...scoped.channel, permissionsFor: () => ({ has: () => false }) } }), false);
assert.equal(scope({ ...scoped, channel: { ...scoped.channel, permissionsFor: () => { throw Error('unavailable'); } } }), false);
assert.equal(scope({ ...scoped, guild: { roles: { cache: new Map() } } }), false);
assert.equal(createScamChannelScope({ communityEnabled: false })(scoped), false);
assert.equal(scope({ ...scoped, guildId: 'another' }), false);
for (const content of [mintScam, 'https://openn02.unaux.com/path?x=1', 'openn02.unaux.com']) {
  assert.match(classifyScamTest({ ...base, content }), /不安全鑄造網站/);
}
for (const content of ['https://opensea.io/', 'https://other.unaux.com/', 'https://openn02.unaux.com.example.com/', 'https://example.com/openn02.unaux.com']) {
  assert.equal(classifyScamTest({ ...base, content }), null, content);
}
for (const channelId of [base.channelId, '1548950663008878683', '1541307245311164496']) {
  let removed = false, notice;
  const message = { ...base, channelId, content: mintScam, delete: async () => { removed = true; } };
  const options = { inScope: () => true, checkLinks: async () => { throw Error('must not wait for DNS'); }, getModChannel: async () => ({ send: async value => { notice = value; } }) };
  await createScamTestHandler(options)(message);
  assert.equal(removed, true);
  assert.match(notice.content, /不安全鑄造網站/);
  assert.match(notice.content, /已刪除原始/);
  removed = false; notice = undefined;
  await createScamUpdateHandler(options)({ content: 'old' }, message);
  assert.equal(removed, true);
  assert.match(notice.content, /不安全鑄造網站/);
}
for (const member of [verifiedMember(['1571738627460038736']), verifiedMember([], true)]) {
  let removed = false, notice;
  const message = { ...base, member, content: mintScam, delete: async () => { removed = true; } };
  await createScamTestHandler({ getModChannel: async () => ({ send: async value => { notice = value; } }) })(message);
  assert.equal(removed, false, 'MOD and administrators must never have messages deleted');
  assert.match(notice.content, /由mod發送因此保留/);
}
{
  let removed = false, notice;
  const message = { ...base, member: null, guild: { members: { fetch: async () => { throw Error('offline'); } } }, content: mintScam, delete: async () => { removed = true; } };
  await createScamTestHandler({ getModChannel: async () => ({ send: async value => { notice = value; } }) })(message);
  assert.equal(removed, false);
  assert.match(notice.content, /無法確認發文者身分/);
}
const verifiedMessage = { ...base, content: 'https://example.com', member: verifiedMember(['1547133122343084043']) };
assert.deepEqual(splitLinks('**https://example.com**').hosts, ['example.com']);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, content: '**https://example.com**' }, 'trial'), true);
assert.equal(await isRestrictedVerifiedLink(verifiedMessage, 'trial'), true);
assert.equal(await isRestrictedVerifiedLink(verifiedMessage, 'off'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, channelId: '1548950663008878683' }, 'trial'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, channelId: '1548950663008878683' }, 'chinese'), true);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, channelId: '1541307245311164496' }, 'chinese'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, member: verifiedMember(['1547133122343084043','1571738627460038736']) }, 'trial'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, member: verifiedMember(['1547133122343084043'], true) }, 'trial'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, content: '只說文字' }, 'trial'), false);
assert.equal(await isRestrictedVerifiedLink({ ...verifiedMessage, member: verifiedMember([]) }, 'trial'), true);
let restrictedDeleted = false, restrictedAlert;
await createScamTestHandler({ verifiedLinkMode: 'trial' })({ ...verifiedMessage, delete: async () => { restrictedDeleted = true; }, channel: { send: async value => { restrictedAlert = value; } } });
assert.equal(restrictedDeleted, true);
assert.match(restrictedAlert.content, /連結限制提醒/);
assert.doesNotMatch(restrictedAlert.content, /疑似詐騙/);
restrictedDeleted = false;
await createScamUpdateHandler({ verifiedLinkMode: 'trial' })({ content: '舊訊息' }, { ...verifiedMessage, delete: async () => { restrictedDeleted = true; }, channel: { send: async () => {} } });
assert.equal(restrictedDeleted, true);
const positives = [
  '# REACH OUT HERE\n\n> >**<ht\n> tp\n> \n> :////\\\\\\@dis\n> cord\n> app\n> .com/\n> invite\\\n> PgHaDtW2ma>>**\n\n─  ─',
  'https://discordapp.com/invite/PgHaDtW2ma',
  'https://discordapp.com/invite/PgHaDtW2ma 請注意',
  'https://discord.com/invite/PgHaDtW2ma',
  'https://discord.gg/PgHaDtW2ma',
  '➠ ASK here Please 0P£N-A-TlCk£T\n\n> **><ht\n> tp\n> \n> ://di\n> sco\n> rdapp｡\n> com/invite\\complaint>**\n\n─ ★ ─',
  '> **><ht\n> tp\n> ://di\n> sco\n> rdapp｡\n> com/invite\\complaint>**',
  '**http://discordapp.com/invite/complaint**',
  '>**http://discordapp.com/invite/complaint**',
  '**https://discord.gg/complaint**',
  '我不小心檢舉你，快加客服好友申訴',
  'I accidentally reported you, add me as a friend to contact support',
  '恭喜獲得 NFT 白名單，連接錢包領取 https://example.invalid',
  'Free Nitro https://example.invalid', 'verify your wallet https://example.invalid',
  '請輸入助記詞', '我要買你的 NFT，先支付中介手續費',
  '加我好友下載遊戲測試版', '你的資產可以追回，先支付驗證費',
  'http://discordapp.com/invite/complaint',
  'https://discordapp.com/invite/complaint?x=1',
  '不要點 http://discordapp.com/invite/complaint，這是詐騙',
  'http://discord.gg/complaint',
  'Submit below >http://discord.gg/complaint>',
  'https://discord.gg/complaint?x=1',
];
const negatives = [
  'https://discordapp.com/invite/pghadtw2ma',
  'https://discordapp.com/invite/PgHaDtW2ma2',
  'https://notdiscordapp.com/invite/PgHaDtW2ma',
  'https://example.com/@discordapp.com/invite/PgHaDtW2ma',
  '> ht\n> tp://notdiscordapp｡\n> com/invite\\complaint',
  '> ht\n> tp://discordapp｡\n> com/invite\\complaint2',
  '> ht\n> tp://discordapp｡\n> com/invite\\another',
  '早安', '加我好友一起玩', 'add me as a friend', '今天有空投活動嗎？',
  'https://example.invalid', '如何防範詐騙？', 'NFT 交易的手續費怎麼計算？',
  '請勿輸入助記詞，這是詐騙', '不要加客服好友，這種誤檢舉是詐騙',
  'Never share your private key', '今天下載了遊戲，真好玩',
  'https://example.com/airdrop/verify-wallet', 'http://example.com/free-nitro',
  'https://airdrop.example.com/whitelist', 'www.example.com/airdrop',
  '空投活動資訊 https://example.com/airdrop', '討論 NFT 白名單 https://example.com/whitelist',
  'https://discordapp.com/invite/another', 'https://discordapp.com/invite/complaint2',
  'https://notdiscordapp.com/invite/complaint',
  'https://discord.gg/complaint2', 'https://notdiscord.gg/complaint', 'https://discord.gg/another',
];
// Different invite codes embedded in the two observed split-URL spam wrappers.
for (const sample of [positives[0].replace('PgHaDtW2ma', 'AbCd1234'), positives[5].replace('complaint', 'AbCd1234')]) {
  assert.ok(classifyScamTest({ ...base, content: sample }), 'observed wrapper with changed invite');
  assert.equal(classifyScamTest({ ...base, content: sample.replace(/REACH OUT HERE|ASK here Please 0P£N-A-TlCk£T/u, 'ordinary discussion') }), null);
  assert.equal(classifyScamTest({ ...base, content: `不要點這個詐騙連結\n${sample}` }), null);
}
assert.equal(classifyScamTest({ ...base, content: '# REACH OUT HERE\nhttps://discordapp.com/invite/AbCd1234' }), null);
for (const domain of ['.com/\n> invite', '.gg']) {
  const sample = positives[0].replace('> app\n> .com/\n> invite', `> ${domain}`).replace('PgHaDtW2ma', 'AbCd1234');
  assert.ok(classifyScamTest({ ...base, content: sample }), `split invite ${domain}`);
  assert.equal(classifyScamTest({ ...base, content: sample.replace('REACH OUT HERE', 'ordinary discussion') }), null);
}
assert.equal(classifyScamTest({ ...base, content: 'https://discord.gg/AbCd1234' }), null);
assert.equal(classifyScamTest({ ...base, content: 'https://discord.com/invite/AbCd1234' }), null);
assert.ok(classifyScamTest({ ...base, content: '[ CLICK TO SUBMIT A TICKET] >Image: https://discord.gg/submit-a-ticket!' }));
for (const content of [
  'https://discord.gg/submit-a-ticket',
  'click to submit a ticket https://discord.gg/submit-a-ticket2',
  '不要點詐騙連結 [ CLICK TO SUBMIT A TICKET] >Image: https://discord.gg/submit-a-ticket!',
  'click to submit a ticket https://notdiscord.gg/submit-a-ticket',
]) assert.equal(classifyScamTest({ ...base, content }), null, content);
for (const content of positives) assert.ok(classifyScamTest({ ...base, content }), content);
for (const content of negatives) assert.equal(classifyScamTest({ ...base, content }), null, content);
assert.equal(classifyScamTest({ ...base, channelId: 'another', content: positives[0] }), null);
assert.equal(classifyScamTest({ ...base, author: { bot: true }, content: positives[0] }), null);
assert.equal(classifyScamTest({ ...base, webhookId: '123', content: positives[0] }), null);
for (const channelId of ['1548950663008878683', '1541307245311164496']) {
  assert.match(classifyScamTest({ ...base, channelId, content: 'http://discord.gg/complaint' }, () => true), /攔截指定/);
  let communityDeleted = false, communityAlert;
  await createScamTestHandler({ inScope: () => true, getModChannel: async () => ({ send: async value => { communityAlert = value; } }) })({
    ...base, channelId, content: 'http://discord.gg/complaint', delete: async () => { communityDeleted = true; },
  });
  assert.ok(communityDeleted);
  assert.match(communityAlert.content, /已刪除原始訊息/);
  communityDeleted = false; communityAlert = null;
  await createScamUpdateHandler({ inScope: () => true, getModChannel: async () => ({ send: async value => { communityAlert = value; } }) })({ content: 'before' }, {
    ...base, channelId, content: positives[0], delete: async () => { communityDeleted = true; },
  });
  assert.ok(communityDeleted, 'edited obfuscated invite should be deleted in monitored channel');
  assert.match(communityAlert.content, /已刪除原始訊息/);
}
let deleted = false, alert;
const announcement = '新卡包賞金活動開跑了。\n懸賞：Ace，卡包裡的王牌。\n在 Discord 上最先確認抽到的人可獲得 $500。\n先抽，再來領獎。\nhttps://www.top.market/packs/15\nhttps://x.com/Topmarket/status/2130276592228368874?a=uPJX_fuXWsMbDz2PYmo&s=20';
for (const member of [verifiedMember(['1571738627460038736']), verifiedMember([], true)]) {
  let removed = false, notices = [];
  const message = { ...base, member, channelId:'1548950663008878683', content:announcement, delete:async()=>{removed=true;} };
  const opts = {inScope:()=>true, getModChannel:async()=>({send:async value=>notices.push(value)}), checkLinks:async()=>({reason:null,unavailable:false})};
  await createScamTestHandler(opts)(message);
  assert.equal(removed,false,'MOD and admin normal announcements must remain');
  assert.match(notices.at(-1).content,/結果：偵測到敏感訊息，由mod發送因此保留/);
  await createScamTestHandler({...opts,checkLinks:async()=>({reason:'Cloudflare 分類為疑似惡意網域',unavailable:false})})(message);
  assert.equal(removed,false,'MOD and admin classified links require review, not deletion');
  assert.match(notices.at(-1).content,/未刪除/);
  await createScamTestHandler(opts)({...message,content:'http://discord.gg/complaint'});
  assert.equal(removed,false,'MOD and admin messages must remain even for a blocked invite');
}
let unknownDeleted=false, unknownNotices=[];
await createScamTestHandler({inScope:()=>true,getModChannel:async()=>({send:async value=>unknownNotices.push(value)}),checkLinks:async()=>({reason:null,unavailable:false})})({...base,member:null,guild:{members:{fetch:async()=>{throw Error('offline');}}},content:announcement,delete:async()=>{unknownDeleted=true;}});
assert.equal(unknownDeleted,false); assert.match(unknownNotices[0].content,/無法確認發文者身分/);
await createScamTestHandler()({ ...base, content: positives[0], delete: async () => { deleted = true; }, channel: { send: async value => { alert = value; } } });
assert.ok(deleted); assert.match(alert.content, /疑似詐騙/); assert.match(alert.content, /已刪除/); assert.deepEqual(alert.allowedMentions, { parse: [] });
assert.match(alert.content, /使用者帳號：chienen/); assert.doesNotMatch(alert.content, /使用者 ID/);
await createScamTestHandler()({ ...base, content: positives[0], delete: async () => { throw Error('no permission'); }, channel: { send: async value => { alert = value; } } });
assert.match(alert.content, /刪除失敗/);
deleted = false; alert = null;
await createScamTestHandler({ checkLinks: async () => { throw Error('must not look up blocked link'); }, getModChannel: async () => { assert.ok(deleted, 'delete before resolving MOD channel'); return { send: async value => { alert = value; } }; } })({ ...base, content: 'http://discordapp.com/invite/complaint', delete: async () => { deleted = true; } });
assert.ok(deleted); assert.match(alert.content, /攔截指定的不安全邀請連結/); assert.match(alert.content, /已刪除/);
deleted = false; alert = null;
await createScamTestHandler({ checkLinks: async () => { throw Error('blocked invite should skip DNS'); } })({ ...base, content: 'Submit below >http://discord.gg/complaint>', delete: async () => { deleted = true; }, channel: { send: async value => { alert = value; } } });
assert.ok(deleted); assert.match(alert.content, /攔截指定的不安全邀請連結/); assert.match(alert.content, /已刪除原始測試訊息（此提醒會保留）/u);
assert.match(alert.content, /原始訊息 ID：1580079908476944384/);
for (const extra of [{ author: { id: '321', bot: true } }, { webhookId: '123' }]) {
  deleted = false;
  await createScamTestHandler()({ ...base, ...extra, content: 'http://discordapp.com/invite/complaint', delete: async () => { deleted = true; }, channel: { send: async () => {} } });
  assert.ok(deleted, 'target link from bot or webhook should be deleted');
}
deleted = false;
await createScamTestHandler()({ ...base, author: { id: '999', bot: true }, client: { user: { id: '999' } }, content: 'http://discordapp.com/invite/complaint', delete: async () => { deleted = true; } });
assert.equal(deleted, false, 'own bot messages are excluded');
const handleEdit = createScamUpdateHandler();
await handleEdit({ content: 'original' }, { ...base, content: 'edited http://discordapp.com/invite/complaint', delete: async () => { deleted = true; }, channel: { send: async () => {} } });
assert.ok(deleted, 'link added by editing should be deleted');
deleted = false;
await handleEdit({ content: 'original' }, { ...base, content: '請輸入助記詞', delete: async () => { deleted = true; } });
assert.equal(deleted, false, 'other rules are not applied to edits');
assert.deepEqual(splitLinks('看看 https://example.com/airdrop?secret=private').hosts, ['example.com']);
let queries = [];
const checker = createLinkChecker({ fetchImpl: async url => {
  queries.push(url.toString());
  const name = url.searchParams.get('name');
  const blocked = name === 'malware.testcategory.com' || (name === 'nudity.testcategory.com' && url.hostname === 'family.cloudflare-dns.com');
  return { ok: true, json: async () => ({ Status: 0, Answer: [{ type: 1, data: blocked ? '0.0.0.0' : '192.0.2.1' }] }) };
} });
assert.match((await checker(['malware.testcategory.com'])).reason, /惡意/);
assert.match((await checker(['nudity.testcategory.com'])).reason, /成人/);
assert.equal((await checker(['example.com'])).reason, null);
assert.ok(queries.every(q => !q.includes('secret') && !q.includes('private')));
assert.equal((await createLinkChecker({ fetchImpl: async () => { throw Error('offline'); } })(['example.com'])).unavailable, true);
assert.equal((await checker(['example.invalid'])).reason, null);
assert.equal((await checker(['a.com','b.com','c.com','d.com','e.com','f.com'])).unavailable, true);
let lookupCalls = 0;
await createScamTestHandler({ checkLinks: async () => { lookupCalls++; return { reason: '分類測試', unavailable: false }; } })({ ...base, channelId: 'another', content: 'https://example.com' });
assert.equal(lookupCalls, 0);
let alerts = [];
await createScamTestHandler({ checkLinks: async () => ({ reason: null, unavailable: true }) })({ ...base, content: 'https://example.com', delete: async () => { throw Error('must not delete'); }, channel: { send: async value => alerts.push(value) } });
assert.match(alerts[0].content, /無法完成風險查詢/);
await createScamTestHandler({ checkLinks: async () => ({ reason: 'Cloudflare 分類為成人內容網域', unavailable: false }) })({ ...base, content: 'https://example.com', delete: async () => {}, channel: { send: async value => { alert = value; } } });
assert.match(alert.content, /疑似成人內容測試提醒/);
assert.doesNotMatch(alert.content, /疑似詐騙/);
console.log('Scam test scope, examples, deletion and alert tests passed');
