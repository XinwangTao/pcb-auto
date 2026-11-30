const L=[];const sleep=ms=>new Promise(r=>setTimeout(r,ms));const A=__CLI__.args;const log=(s,v)=>L.push(v===undefined?{s}:{s,v});
try{
  const projUuid=A.projectUuid;
  await eda.dmt_Project.openProject(projUuid); await sleep(2000);
  await eda.dmt_Project.waitForReady(projUuid,90000);
  const boards=(await eda.dmt_Board.getAllBoardsInfo())||[]; const b=boards[0];
  const schematicName=b.schematic.name, pageName=b.schematic.page[0].name;
  const pageUuid=b.schematic.page[0].uuid;
  log("page",{schematicName,pageName,pageUuid});
  // 1) 现有功能分组
  try{
    const g=await eda.sch_SourceDocument.getFunctionGroups({projectId:projUuid,schematicName,pageName});
    log("groups",{ok:g&&g.ok,n:(g&&Array.isArray(g.value))?g.value.length:null,sample:(g&&Array.isArray(g.value))?g.value.slice(0,2):(g&&g.error)});
  }catch(e){log("groupsErr",String(e&&e.message).slice(0,200));}
  // 2) 功能分组的类在哪
  try{
    const cls=await eda.sys_Help.getClasses?eda.sys_Help.getClasses():null;
    log("helpApi", !!cls);
  }catch(e){log("helpErr",String(e&&e.message).slice(0,120));}
}catch(e){log("FATAL",String(e&&e.message).slice(0,300));}
return {ok:true,L};
