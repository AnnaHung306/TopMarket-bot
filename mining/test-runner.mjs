import {loadEnvFile} from 'node:process';
import {Client,GatewayIntentBits,PermissionsBitField,REST,Routes,SlashCommandBuilder} from 'discord.js';
import {createMiningTestModule} from './module.mjs';

try{loadEnvFile()}catch(error){if(error.code!=='ENOENT')throw error}
if(process.env.MINING_BRIDGE_TEST_ENABLED!=='true')throw Error('MINING_BRIDGE_TEST_DISABLED');
if(!process.env.DISCORD_TOKEN||!/^\d{17,20}$/.test(process.env.DISCORD_CLIENT_ID||''))throw Error('MINING_BRIDGE_DISCORD_CONFIG_INVALID');
const mining=createMiningTestModule({env:process.env,SlashCommandBuilder});
const client=new Client({intents:[GatewayIntentBits.Guilds]});
client.once('clientReady',async()=>{
  try{
    const guild=await client.guilds.fetch(mining.guildId);
    const channel=await guild.channels.fetch(process.env.MINING_BRIDGE_TEST_CHANNEL_ID);
    if(!channel||channel.name!=='mod-only'||!channel.permissionsFor(guild.roles.everyone)||channel.permissionsFor(guild.roles.everyone).has(PermissionsBitField.Flags.ViewChannel))throw Error('MINING_BRIDGE_PRIVATE_CHANNEL_UNVERIFIED');
    const rest=new REST().setToken(process.env.DISCORD_TOKEN);
    await rest.post(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID,mining.guildId),{body:mining.commandData});
    console.info('MINING_BRIDGE_PRIVATE_TEST_READY');
  }catch(error){console.error('MINING_BRIDGE_PRIVATE_TEST_START_FAILED',error.code||error.message);client.destroy();process.exitCode=1}
});
client.on('interactionCreate',interaction=>void mining.handle(interaction).catch(error=>console.error('MINING_BRIDGE_PRIVATE_TEST_FAILED',error.code||error.name)));
await client.login(process.env.DISCORD_TOKEN);
