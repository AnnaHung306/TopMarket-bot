// Scope is private by default; community monitoring needs explicit configuration.
import { MessageFlags } from 'discord.js';
import { createLinkChecker, splitLinks } from './discord-link-check.mjs';
import { createChannelScope, moderatorChannel, MOD_CHANNEL } from './discord-channel-scope.mjs';
import { isRestrictedVerifiedLink, moderatorStatus } from './discord-verified-link-policy.mjs';
import { knownScamTemplate, scamEvidence, scamEvidenceReply } from './discord-scam-templates.mjs';
const privateScope = createChannelScope();
const FRIEND = /(?:加.{0,4}(?:好友|朋友|微信|賴|line)|add\s+(?:me|him|her|my\s+account).{0,12}friend|friend\s+request)/iu;
const REWARD = /(?:free\s+nitro|nitro.{0,16}(?:giveaway|gift|free)|免費\s*nitro|免费\s*nitro|airdrop|giveaway|whitelist|白名單|白名单|空投|中獎|中奖|獎勵|奖励|領獎|领奖)/iu;
const REWARD_ACTION = /(?:免費\s*nitro|免费\s*nitro|free\s+nitro|nitro.{0,16}(?:giveaway|gift|free)|claim|collect|redeem|領取|领取|領獎|领奖|領|领|中獎|中奖|免費|免费|恭喜)/iu;
const WALLET = /(?:wallet|錢包|钱包|帳號|账号|account)/iu;
const VERIFY = /(?:verify|connect|sync|repair|suspend|lock|驗證|验证|連接|连接|同步|修復|修复|凍結|冻结|停權|停权)/iu;
const SECRET = /(?:seed\s+phrase|recovery\s+phrase|private\s+key|助記詞|助记词|私鑰|私钥)/iu;
const REQUEST = /(?:send|share|enter|provide|submit|輸入|输入|提供|傳送|傳給|传送|发送|告訴我|告诉我)/iu;
const REPORT = /(?:accidentally\s+reported|mistakenly\s+reported|誤.{0,4}(?:檢舉|举报)|误.{0,4}(?:檢舉|举报)|不小心.{0,6}(?:檢舉|举报))/iu;
const SUPPORT = /(?:support|客服|申訴|申诉|appeal)/iu;
const NFT = /(?:\bnft\b|數位藏品|数字藏品)/iu;
const TRADE = /(?:buy|purchase|交易|收購|收购|買|买|中介|escrow)/iu;
const FEE = /(?:pay|fee|payment|付款|支付|繳|缴|手續費|手续费|費用|费用)/iu;
const PAY = /(?:\bpay\b|payment|付款|支付|繳|缴)/iu;
const GAME = /(?:game|遊戲|游戏|試玩|试玩|測試員|测试员)/iu;
const DOWNLOAD = /(?:download|install|下載|下载|安裝|安装|安裝檔|安装包)/iu;
const RECOVER = /(?:recover|recovery|追回|找回|恢復|恢复)/iu;
const FUNDS = /(?:funds|assets|crypto|資產|资产|損失|损失|款項|款项)/iu;
// A clear warning is left for human review rather than automatically deleted.
const WARNING = /(?:不要|請勿|请勿|切勿|別|别|千萬不要|千万不要|勿|do\s+not|don't|never).{0,16}(?:加|提供|輸入|输入|傳|发送|點|点|連接|连接|download|install|share|send|enter|click|connect)/iu;
const BLOCKED_INVITE = /(?<![@\w.-])(?:https?:\/\/)?(?:discordapp\.com\/invite|discord\.gg)\/complaint\/?(?=$|[?#\s,.;!<>()[\]*_~`|])/iu;
const BLOCKED_REASON = '攔截指定的不安全邀請連結';
const BLOCKED_MINT_HOST = 'openn02.unaux.com';
const BLOCKED_MINT_REASON = '攔截指定的不安全鑄造網站';
function isBlockedMintHost(content) {
  return splitLinks(content).hosts.includes(BLOCKED_MINT_HOST);
}
// Restrict reconstruction to this exact known invite, not arbitrary links.
const OBFUSCATED_INVITE = /(?<![@\w.-])(?:discordapp\.com\/invite|discord\.gg)\/complaint(?=$|[?#,.;!<>()[\]_~`|])/iu;
// Discord invite codes are case-sensitive; do not match a different code.
const EXACT_TICKET_INVITE = /(?<![@\w.-])(?:discord(?:app)?\.com\/invite|discord\.gg)\/([a-z0-9]+)(?=$|[?#,.;!<>()[\]_~`|])/giu;
const DIRECT_TICKET_INVITE = /(?<![@\w.-])(?:discord(?:app)?\.com\/invite|discord\.gg)\/([a-z0-9]+)(?=$|[?#\s,.;!<>()[\]*_~`|])/giu;
// Match only the observed full spam wrappers, with a split, quoted invite host.
// A ticket instruction or an invite on its own is not enough.
const SPLIT_TICKET_HOST = /di\s*\n\s*>\s*sco\s*\n\s*>\s*rd(?:app)?[。｡.]|dis\s*\n\s*>\s*cord\s*\n\s*>\s*(?:app\s*\n\s*>\s*)?[。｡.]/iu;
const SPAM_TICKET_WRAPPER = /^(?:#\s*REACH\s+OUT\s+HERE|➠\s*ASK\s+here\s+Please\s+0P£N-A-TlCk£T)\s*$/imu;
const ANY_OBSERVED_INVITE = /(?<![@\w.-])(?:discord(?:app)?\.com\/invite|discord\.gg)\/[a-z0-9_-]{2,32}(?=$|[?#,.;!<>()[\]_~`|])/iu;
// Public report, 2025: https://www.reddit.com/r/regex/comments/1kezzle/
// Vanity codes can be reassigned; require the reported text as well as the code.
const REPORTED_TICKET_TEXT = /\bclick\s+to\s+submit\s+a\s+ticket\b/iu;
const REPORTED_TICKET_INVITE = /(?<![@\w.-])discord\.gg\/submit-a-ticket(?=$|[?#\s,.;!<>()[\]*_~`|])/u;
function isBlockedInvite(content) {
  if (BLOCKED_INVITE.test(content)) return true;
  if ([...content.matchAll(DIRECT_TICKET_INVITE)].some(match => match[1] === 'PgHaDtW2ma')) return true;
  if (!WARNING.test(content) && REPORTED_TICKET_TEXT.test(content) && REPORTED_TICKET_INVITE.test(content)) return true;
  const reconstructed = content
    .replace(/^\s*>\s?/gmu, '')
    .replace(/[。｡]/gu, '.')
    .replace(/\\/gu, '/')
    .replace(/[\s*<]/gu, '');
  if (OBFUSCATED_INVITE.test(reconstructed)) return true;
  const ticket = reconstructed.replace(/\/{2,}/gu, '/')
    .replace(/https?:\/@(?=(?:discord(?:app)?\.com\/invite|discord\.gg)\/PgHaDtW2ma(?:$|[?#,.;!<>()[\]_~`|]))/giu, 'https:/');
  if ([...ticket.matchAll(EXACT_TICKET_INVITE)].some(match => match[1] === 'PgHaDtW2ma')) return true;
  if (!WARNING.test(content) && SPAM_TICKET_WRAPPER.test(content) && SPLIT_TICKET_HOST.test(content)) {
    const unwrapped = ticket.replace(/https?:\/@(?=(?:discord(?:app)?\.com\/invite|discord\.gg)\/)/giu, 'https:/');
    return ANY_OBSERVED_INVITE.test(unwrapped);
  }
  return false;
}

function eligibleMessage(message, inScope) {
  return inScope(message) && !message.author?.bot &&
    !message.webhookId && typeof message.content === 'string';
}
export function classifyScamTest(message, inScope = privateScope) {
  if (!eligibleMessage(message, inScope)) return null;
  const content = message.content.normalize('NFKC');
  const { hosts, text } = splitLinks(content);
  const hasLink = hosts.length > 0;
  if (isBlockedMintHost(content)) return BLOCKED_MINT_REASON;
  if (isBlockedInvite(content)) return BLOCKED_REASON;
  if (WARNING.test(text)) return null;
  if (SECRET.test(text) && REQUEST.test(text)) return '要求提供錢包敏感資訊';
  if (REPORT.test(text) && SUPPORT.test(text) && (FRIEND.test(text) || hasLink)) return '誤檢舉搭配客服及聯絡方式';
  if (RECOVER.test(text) && FUNDS.test(text) && ((FEE.test(text) && PAY.test(text)) || (WALLET.test(text) && VERIFY.test(text)))) return '資產追回搭配付款或錢包操作';
  if (NFT.test(text) && TRADE.test(text) && FEE.test(text) && PAY.test(text)) return 'NFT 交易搭配付款要求';
  if (GAME.test(text) && DOWNLOAD.test(text) && (FRIEND.test(text) || hasLink)) return '遊戲下載搭配連結或加好友';
  if (hasLink && REWARD.test(text) && REWARD_ACTION.test(text)) return '獎勵或 Nitro 話術搭配連結';
  if (hasLink && WALLET.test(text) && VERIFY.test(text)) return '帳號或錢包驗證話術搭配連結';
  return null;
}

async function summarizeScamEvidence(message, reason, templateStore) {
  const sample = scamEvidence(message.content);
  const known = knownScamTemplate(message.content,sample);
  if (known) return {label:`詐騙模板 ${known.id}（${known.reason}）`};
  if (!sample) return null;
  if (templateStore) {
    try {
      await templateStore.initialize();
      const entry = await templateStore.record({guildId:message.guildId,reason,sample});
      return entry.isNew
        ? {label:`新樣式，已保留為詐騙模板 ${entry.id}`,sample}
        : {label:`符合詐騙模板 ${entry.id}`};
    } catch (error) { console.error('SCAM_TEMPLATE_WRITE_FAILED',error.code || error.name); }
  }
  return {label:'模板外文案（尚無模板編號）',sample};
}

export function createScamTestHandler({ checkLinks = createLinkChecker(), now = Date.now, canAct = async () => true, inScope = privateScope, getModChannel = moderatorChannel, targetOnly = false, verifiedLinkMode = 'off', templateStore = null } = {}) {
  let lastUnavailableAlert = 0;
  return async message => {
    if (!inScope(message) || typeof message.content !== 'string' || message.system || !message.author?.id) return;
    if (message.client?.user?.id && message.author.id === message.client.user.id) return;
    const normalizedContent = message.content.normalize('NFKC');
    const blockedMint = isBlockedMintHost(normalizedContent);
    const blockedInvite = blockedMint || isBlockedInvite(normalizedContent);
    const verifiedLink = !blockedInvite && await isRestrictedVerifiedLink(message, verifiedLinkMode);
    if ((!blockedInvite && !verifiedLink && (targetOnly || !eligibleMessage(message, inScope))) || !await canAct()) return;
    let result, template;
    if (blockedInvite || verifiedLink) {
      const moderator = await moderatorStatus(message);
      if (moderator !== false) {
        try {
          const channel = await getModChannel(message);
          const outcome = moderator === true ? '偵測到敏感訊息，由mod發送因此保留' : '無法確認發文者身分，訊息保留，請人工檢查';
          await channel.send({ content: `⚠️ 防詐提醒（未刪除）\n使用者帳號：${message.author.username || '無法取得帳號'}\n頻道 ID：${message.channelId}\n訊息 ID：${message.id}\n原因：${blockedMint ? BLOCKED_MINT_REASON : blockedInvite ? BLOCKED_REASON : '一般成員發布連結'}\n結果：${outcome}`, allowedMentions: { parse: [] } });
        } catch (error) { console.error('Scam test alert failed:', error.message); }
        return;
      }
      try { await message.delete(); result = message.channelId === MOD_CHANNEL ? '已刪除原始測試訊息（此提醒會保留）' : '已刪除原始訊息（此提醒會保留）'; }
      catch (error) { console.error('Blocked invite deletion failed:', error.code ?? error.message); result = '刪除失敗（訊息可能已刪除或權限不足）'; }
      if (blockedInvite && await canAct()) {
        template = await summarizeScamEvidence(message,blockedMint ? BLOCKED_MINT_REASON : BLOCKED_REASON,templateStore);
      }
    }
    let modChannel;
    try { modChannel = await getModChannel(message); }
    catch (error) { console.error('Scam moderation channel unavailable:', error.message); return; }
    const { hosts } = splitLinks(message.content.normalize('NFKC'));
    let lookup = { reason: null, unavailable: false };
    if (hosts.length && !blockedInvite && !verifiedLink) {
      try { lookup = await checkLinks(hosts); }
      catch { lookup = { reason: null, unavailable: true }; }
    }
    if (lookup.unavailable && now() - lastUnavailableAlert >= 300000 && await canAct()) {
      lastUnavailableAlert = now();
      try { await modChannel.send({ content: `${message.channelId === MOD_CHANNEL ? '⚠️ 測試提醒' : '⚠️ 提醒'}：部分網域無法完成風險查詢，請 Mod 人工檢查；未查到不代表安全。`, allowedMentions: { parse: [] } }); }
      catch (error) { console.error('Link lookup alert failed:', error.message); }
    }
    const reason = blockedMint ? BLOCKED_MINT_REASON : blockedInvite ? BLOCKED_REASON : verifiedLink ? '一般成員發布連結' : lookup.reason || classifyScamTest(message, inScope);
    if (!reason || !await canAct()) return;
    if (!blockedInvite && !verifiedLink) {
      const moderator = await moderatorStatus(message);
      if (moderator === true || moderator === null) {
        const outcome = moderator === true ? '偵測到敏感訊息，由mod發送因此保留' : '無法確認發文者身分，訊息保留，請人工檢查';
        try { await modChannel.send({ content: `⚠️ 防詐提醒（未刪除）\n使用者帳號：${message.author.username || '無法取得帳號'}\n頻道 ID：${message.channelId}\n訊息 ID：${message.id}\n原因：${reason}\n結果：${outcome}`, allowedMentions: { parse: [] } }); }
        catch (error) { console.error('Scam test alert failed:', error.message); }
        return;
      }
    }
    const kind = reason === 'Cloudflare 分類為成人內容網域' ? '成人內容' : '詐騙';
    const title = verifiedLink ? '🔗 連結限制提醒' : `⚠️ 疑似${kind}${message.channelId === MOD_CHANNEL ? '測試' : ''}提醒`;
    if (!blockedInvite && !verifiedLink) {
      try { await message.delete(); result = message.channelId === MOD_CHANNEL ? '已刪除原始測試訊息（此提醒會保留）' : '已刪除原始訊息（此提醒會保留）'; }
      catch { result = '刪除失敗（訊息可能已刪除或權限不足）'; }
    }
    if (!await canAct()) return;
    try {
      if (!blockedInvite && !verifiedLink && kind === '詐騙') template = await summarizeScamEvidence(message,reason,templateStore);
      const notice = `${title}\n使用者帳號：${message.author.username || '無法取得帳號'}${message.channelId === MOD_CHANNEL ? '' : `\n頻道 ID：${message.channelId}`}\n原始訊息 ID：${message.id}\n原因：${reason}\n結果：${result}\n請由 Mod 人工確認；分類可能有誤。`;
      const evidence = scamEvidenceReply(template ? `${notice}\n${template.label}` : notice,template?.sample);
      if (!await canAct()) return;
      await modChannel.send({
        ...evidence,
        flags: MessageFlags.SuppressEmbeds,
        allowedMentions: { parse: [] },
      });
    } catch (error) { console.error('Scam test alert failed:', error.message); }
  };
}

// Edits can add the specified link after the initial message was delivered.
export function createScamUpdateHandler(options = {}) {
  const inScope = options.inScope || privateScope;
  const handle = createScamTestHandler({ ...options, inScope, targetOnly: true });
  return async (oldMessage, newMessage) => {
    if (!inScope(newMessage)) return;
    if (!newMessage.partial && oldMessage.content === newMessage.content) return;
    if (newMessage.partial) {
      try { newMessage = await newMessage.fetch(); }
      catch (error) { console.error('Edited message could not be checked:', error.message); return; }
    }
    await handle(newMessage);
  };
}
