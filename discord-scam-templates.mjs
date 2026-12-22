import {createHash} from 'node:crypto';
import {AttachmentBuilder} from 'discord.js';

const mintHost = 'openn02[.]unaux[.]com';
const mintSample = [
  'We are excited to announce a new, free Mint opportunity in partnership with OpenSea!',
  '🚀Members of this server are invited to participate.',
  `To secure your spot, please visit the official minting page: [MINT HERE](〔連結：${mintHost}〕)`,
  'We encourage you to participate soon, as selection is limited.',
].join('\n');
export const knownScamTemplates = [
  {id:1,reason:'假客服邀請（REACH OUT HERE）',sample:'REACH OUT HERE\n下方附上偽裝過的 Discord 邀請連結。'},
  {id:2,reason:'假客服邀請（開啟工單／申訴）',sample:'ASK here Please 0P£N-A-TlCk£T\n下方附上偽裝過的 Discord 邀請連結。亦曾以單獨邀請連結發送。'},
  {id:3,reason:'假冒 OpenSea 免費 Mint',sample:mintSample},
];

const links = /(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>()[\]]+|(?<![@\w.-])(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}(?:[/?#][^\s<>()[\]]*)?/giu;
const normalizeLines = text => text.normalize('NFKC').replace(/[\p{Cf}\r\x00-\x08\x0b\x0c\x0e-\x1f]/gu,'');
const oneLine = text => text.replace(/\s+/gu,' ').trim();
const defang = text => text.replace(/[.。｡]/gu,'[.]').replace(/:/gu,'[:]');

export function scamEvidence(content) {
  return normalizeLines(content)
    .replace(/<[@#][!&]?\d+>|@everyone\b|@here\b/giu,'〔Discord 提及〕')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,63}/giu,'〔電子郵件〕')
    .replace(links, raw=>{
      const value = raw.replace(/[\s.,!?;:，。！？；：*`~|]+$/u,'');
      try {
        const url = new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(value) ? value : `https://${value}`);
        const path = url.pathname==='/' ? '' : url.pathname;
        return `〔連結：${defang(url.host)}${defang(path)}〕`;
      } catch {
        return '〔連結已隱藏〕';
      }
    })
    .replace(/```/gu,'ˋˋˋ')
    .trim();
}

function ticketDestination(text) {
  const compact = text.trim().replace(/[?#][^\s<>]*$/u,'').replace(/[。｡]/gu,'.').replace(/[\s>*<`~]/gu,'')
    .replace(/\\+/gu,'/').replace(/\/{2,}/gu,'/');
  return compact.match(/^(?:https?:\/)?@?(?:discord(?:app)?\.com\/invite\/|discord\.gg\/)([a-z\d_-]{2,32})\/?$/iu)?.[1];
}

export function knownScamTemplate(content, sample) {
  const [heading, ...body] = normalizeLines(content).trim().split('\n');
  const destination = ticketDestination(body.filter(line=>!/^\s*[─★\s]+$/u.test(line)).join('\n'));
  if (destination && /^#\s*REACH\s+OUT\s+HERE\s*$/iu.test(heading)) return knownScamTemplates[0];
  if (destination && /^➠\s*ASK\s+here\s+Please\s+0P£N-A-TlCk£T\s*$/iu.test(heading)) return knownScamTemplates[1];
  const bare = ticketDestination(content);
  if (bare === 'PgHaDtW2ma') return knownScamTemplates[0];
  if (bare?.toLowerCase() === 'complaint') return knownScamTemplates[1];
  const text = oneLine(sample.replace(/\\(?=[()[\]])/gu,''));
  if (text === oneLine(mintSample) || text === `〔連結：${mintHost}〕`) return knownScamTemplates[2];
  return null;
}

export function createScamTemplateStore(sql) {
  let initializing;
  return {
    async initialize() {
      initializing ||= Promise.resolve(sql`CREATE TABLE IF NOT EXISTS discord_scam_templates (
        id integer GENERATED ALWAYS AS IDENTITY (START WITH 4) PRIMARY KEY,
        guild_id text NOT NULL,
        pattern_key text NOT NULL,
        reason text NOT NULL,
        sample text NOT NULL,
        UNIQUE (guild_id, pattern_key)
      )`).catch(error=>{initializing=undefined;throw error;});
      await initializing;
    },
    async record({guildId,reason,sample}) {
      const key = createHash('sha256').update(oneLine(sample).toLowerCase()).digest('hex');
      const find = async () => (await sql`SELECT id FROM discord_scam_templates WHERE guild_id=${guildId} AND pattern_key=${key}`)[0];
      const existing = await find();
      if (existing) return {id:existing.id,isNew:false};
      const [created] = await sql`INSERT INTO discord_scam_templates (guild_id,pattern_key,reason,sample)
        VALUES (${guildId},${key},${reason},${sample})
        ON CONFLICT (guild_id,pattern_key) DO NOTHING RETURNING id`;
      return created ? {id:created.id,isNew:true} : {id:(await find()).id,isNew:false};
    },
    async find(guildId,id) {
      return (await sql`SELECT id,reason,sample FROM discord_scam_templates WHERE guild_id=${guildId} AND id=${id}`)[0];
    },
    async list(guildId,after,limit) {
      return sql`SELECT id,reason FROM discord_scam_templates WHERE guild_id=${guildId} AND id>${after} ORDER BY id LIMIT ${limit}`;
    },
  };
}

export function scamEvidenceReply(heading, sample) {
  if (!sample) return {content:heading};
  if (sample.length <= 1200) return {content:`${heading}\n\`\`\`text\n${sample}\n\`\`\``};
  return {
    content:`${heading}\n完整文案見附件，連結已去活化。`,
    files:[new AttachmentBuilder(Buffer.from(sample,'utf8'),{name:'scam-evidence.txt'})],
  };
}
