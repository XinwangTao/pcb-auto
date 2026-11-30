const L=[];const A=__CLI__.args;const log=(s,v)=>L.push(v===undefined?{s}:{s,v});
try{const devs=await eda.lib_Device.getByLcscIds(A.lcscs||["C25804"]);log("n",devs.length);log("keys",Object.keys(devs[0]||{}));log("sample",devs[0]);}catch(e){log("FATAL",String(e&&e.message).slice(0,300));}
return {ok:true,L};
