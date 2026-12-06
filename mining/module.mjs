import {createMiningBridge} from './bridge.mjs';

// This command is intentionally limited to an explicitly configured private
// test channel. It records a bridge test, not a task completion or reward.
export function createMiningTestModule({env,SlashCommandBuilder,fetchFn=fetch}){
  if(env.MINING_BRIDGE_TEST_ENABLED!=='true')return null;
  const guildId=env.MINING_BRIDGE_TEST_GUILD_ID,channelId=env.MINING_BRIDGE_TEST_CHANNEL_ID;
  if(!/^\d{17,20}$/.test(guildId||'')||!/^\d{17,20}$/.test(channelId||''))throw Error('MINING_BRIDGE_TEST_CHANNEL_INVALID');
  const bridge=createMiningBridge({origin:env.MINING_BRIDGE_ORIGIN,token:env.MINING_DISCORD_BRIDGE_TOKEN,fetchFn});
  const command=new SlashCommandBuilder().setName('mining-bridge-test').setDescription('私人測試礦坑資料交換').setDefaultMemberPermissions(0);
  return {guildId,commandData:command.toJSON(),async handle(interaction){
    if(!interaction.isChatInputCommand()||interaction.commandName!=='mining-bridge-test')return;
    if(interaction.guildId!==guildId||interaction.channelId!==channelId){
      await interaction.reply({content:'此測試僅限指定私人頻道。',flags:64});return;
    }
    const everyone=interaction.guild?.roles?.everyone;
    const permissions=everyone&&interaction.channel?.permissionsFor?.(everyone);
    if(interaction.channel?.name!=='mod-only'||!permissions||permissions.has(1024n)){
      await interaction.reply({content:'無法確認測試頻道為私人頻道，已停止測試。',flags:64});return;
    }
    await interaction.deferReply({flags:64});
    try{
      const player=await bridge.player(interaction.user.id);
      await bridge.record({discordId:interaction.user.id,interactionId:interaction.id,activityKey:'bridge_test'});
      const digs=player.digs===null?'尚無紀錄':String(player.digs);
      await interaction.editReply(`礦坑連線測試成功：礦鎬 ${player.pickaxes} 支，紀錄挖掘 ${digs} 次。此操作不發放獎勵。`);
    }catch(error){
      await interaction.editReply(error.status===404?'此 Discord 尚未與礦坑帳號綁定。':'目前無法連接礦坑測試服務，請稍後再試。');
    }
  }};
}
