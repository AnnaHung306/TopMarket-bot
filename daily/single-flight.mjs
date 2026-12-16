// Share only an in-flight operation. A completed success or failure is never
// cached: the next caller performs a fresh safety check.
export function singleFlight(operation) {
  let pending=null;
  return (...args)=>{
    if(pending) return pending;
    const current=Promise.resolve().then(()=>operation(...args));
    pending=current;
    void current.then(
      ()=>{if(pending===current) pending=null;},
      ()=>{if(pending===current) pending=null;},
    );
    return current;
  };
}
