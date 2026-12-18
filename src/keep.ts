import type {Look} from './look'

/**
 * The looks this page holds, kept apart from the components that draw them.
 *
 * A look can only be taken while its owner wears that avatar. If the item is built again on this page (the platform
 * redraws it, or the shared state blinks for a moment) and the look went with it, it would be taken again from
 * whatever the owner wears by then. So a look stays here until the stand is really given to somebody else or cleared.
 */
interface Kept{key:string;look:Look;timer:ReturnType<typeof setTimeout>|null}
const KEY=Symbol.for('xrift.avatar-pedestal.looks.v1')
const all=():Map<string,Kept>=>((globalThis as Record<symbol,unknown>)[KEY]??=new Map<string,Kept>()) as Map<string,Kept>
const CLEARED_MS=2500,UNMOUNTED_MS=4000

function drop(id:string,k:Kept){if(k.timer)clearTimeout(k.timer);k.look.dispose();if(all().get(id)===k)all().delete(id)}
function later(id:string,k:Kept,ms:number){if(k.timer)clearTimeout(k.timer);k.timer=setTimeout(()=>{k.timer=null;drop(id,k)},ms)}

/** What the stand shows now (key: whose look and which putting-up, or null for an empty stand): the look kept for it, if any. */
export function kept(id:string,key:string|null):Look|null{
 const k=all().get(id)
 if(!k)return null
 if(key===k.key){if(k.timer){clearTimeout(k.timer);k.timer=null}return k.look}
 // somebody else's look is up: this one is over. An empty stand may be a blink of the shared state: wait a little
 if(key===null){if(!k.timer)later(id,k,CLEARED_MS)}else drop(id,k)
 return null
}
export function keep(id:string,key:string,look:Look){
 const old=all().get(id)
 if(old&&old.look!==look)drop(id,old)
 all().set(id,{key,look,timer:null})
}
/** the item is gone from this page (for good, unless it is built again soon) */
export function unmounted(id:string){const k=all().get(id);if(k)later(id,k,UNMOUNTED_MS)}
