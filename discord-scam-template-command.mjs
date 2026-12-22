import {escapeMarkdown,MessageFlags,PermissionFlagsBits,SlashCommandBuilder} from 'discord.js';
import {mayManageActivity} from './daily/moderator-access.mjs';
import {createScamTemplateStore,knownScamTemplates,scamEvidenceReply} from './discord-scam-templates.mjs';

export const scamTemplateCommand = new SlashCommandBuilder()
  .setName('scam-template')
  .setDescription('查詢疑似詐騙模板（僅 MOD）')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addIntegerOption(option=>option.setName('id').setDescription('查詢指定模板編號').setMinValue(1))
  .addIntegerOption(option=>option.setName('after').setDescription('從指定模板編號之後繼續列出').setMinValue(1));

const pageSize = 15;

export function createScamTemplateCommand({sql,guildId,modChannelId,moderatorRoleId,logger=console}) {
  const store = createScamTemplateStore(sql);
  return async interaction=>{
    if (!mayManageActivity(interaction,{guildId,modChannelId,moderatorRoleId})) {
      return interaction.reply({content:'僅限 MOD 在私人管理頻道查詢。',flags:MessageFlags.Ephemeral});
    }
    await interaction.deferReply({flags:MessageFlags.Ephemeral});
    const id = interaction.options.getInteger('id');
    const after = interaction.options.getInteger('after');
    const respond = payload=>interaction.editReply({
      ...(typeof payload === 'string' ? {content:payload} : payload),
      allowedMentions:{parse:[]},flags:MessageFlags.SuppressEmbeds,
    });
    if (id && after) return respond('一次請選擇查詢編號或翻頁。');
    const label = row=>`詐騙模板 ${row.id}｜${escapeMarkdown(row.reason)}`;
    if (id) {
      try {
        const row = knownScamTemplates.find(template=>template.id===id) || await store.find(guildId,id);
        return respond(row ? scamEvidenceReply(`**${label(row)}**\n僅供 MOD 判讀。`,row.sample) : `查無詐騙模板 ${id}。`);
      } catch(error) {
        logger.error('SCAM_TEMPLATE_READ_FAILED',error.code || error.name);
        return respond('目前無法讀取自動新增的模板，請稍後再試。');
      }
    }
    const start = after ?? 0;
    const builtIn = knownScamTemplates.filter(template=>template.id>start);
    let recorded = [], unavailable = false;
    try { recorded = await store.list(guildId,start,pageSize+1-builtIn.length); }
    catch(error) {
      logger.error('SCAM_TEMPLATE_READ_FAILED',error.code || error.name);
      unavailable = true;
    }
    const templates = [...builtIn,...recorded];
    const page = templates.slice(0,pageSize);
    const lines = ['**疑似詐騙模板**',...page.map(label)];
    if (!page.length) lines.push('此頁沒有模板。');
    if (unavailable) lines.push('自動新增的模板暫時無法讀取。');
    if (templates.length>pageSize) lines.push(`下一頁用 \`/scam-template after:${page.at(-1).id}\`。`);
    lines.push('用 `/scam-template id:編號` 查看保留的文案。');
    return respond(lines.join('\n'));
  };
}
