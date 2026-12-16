import {midnight} from './time.mjs';

// Read history only: never recreate a possibly published giveaway during recovery.
export async function recoverGiveawayMessage({channel,day,commitment,botId}) {
  const expected=`🎉 **GIVEAWAY** 🎉\n${day}`;
  const since=midnight(day)-86400000;
  let before, found=null;
  for(let pageNo=0;pageNo<100;pageNo++) {
    const page=await channel.messages.fetch({limit:100,...(before?{before}:{})});
    for(const message of page.values()) {
      if(message.author?.id!==botId || message.content!==expected) continue;
      const description=message.embeds?.[0]?.description || '';
      const buttons=(message.components || []).flatMap(row=>row.components || []);
      const ids=buttons.map(item=>item.customId || item.custom_id);
      const legacy=description.includes(`\`${commitment}\``) && ids.includes(`owned-giveaway:${day}:join`);
      const compact=ids.includes(`owned-giveaway:${day}:join:${commitment}`);
      if(!legacy && !compact) throw Error('GIVEAWAY_RECOVERY_MESSAGE_MISMATCH');
      if(found && found.id!==message.id) throw Error('GIVEAWAY_RECOVERY_MULTIPLE_MESSAGES');
      found=message;
    }
    if(page.size<100 || Math.min(...[...page.values()].map(m=>m.createdTimestamp))<since) return found;
    before=page.last()?.id;
    if(!before) throw Error('GIVEAWAY_RECOVERY_CURSOR_INVALID');
  }
  throw Error('GIVEAWAY_RECOVERY_HISTORY_LIMIT');
}
