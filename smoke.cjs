const {app}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const bundled=require('./games-manifest.json');
const install=process.argv.includes('--install-slamway');
const realFetch=global.fetch;
let roster=bundled;
global.fetch=async(url,options)=>{
  if(String(url).endsWith('/main/games-manifest.json')){
    if(!roster)throw Error('offline');
    return Response.json(roster);
  }
  if(!install)return new Response(null,{status:404});
  return realFetch(url,options);
};
app.on('browser-window-created',(_,w)=>w.hide());
require('./main');
const profile=fs.mkdtempSync(path.join(app.getPath('temp'),'nwah-test-'));
app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'launcher-settings.json'),JSON.stringify({
  customGames:[{id:'legacy'}],manifestUrl:'',gameOverrides:{slamway:{title:'Old entry'}}
}));
app.on('browser-window-created',(_,w)=>{
  const run=code=>w.webContents.executeJavaScript(code);
  w.webContents.once('did-finish-load',async()=>{
    try{
      for(let i=0;i<300&&!(await run('state.manifest && !byId("btnSyncAll").disabled'));i++)
        await new Promise(resolve=>setTimeout(resolve,100));
      assert.equal(await run('document.querySelectorAll(".game-card-outer").length'),bundled.games.length);
      assert.equal(await run('typeof require'), 'undefined');
      assert.equal(await run('!!byId("btnAddNewGame") || !!byId("inpManifestUrl")'),false);
      assert.equal(await run('getSelectedGame().title'),bundled.games[0].title);
      if(install){
        const url=await run('state.gameStatus.slamway.downloadUrl');
        console.log(url);
        assert.equal(url,'https://github.com/shadowhaven123-arch/moogames/releases/download/slamway/Slamway-Windows.zip');
        await run('handlePrimaryAction()');
        assert.equal(await run('byId("btnActionLabel").textContent'),'LAUNCH');
        const dir=path.join(profile,'InstalledGames','slamway');
        assert(fs.readdirSync(dir,{recursive:true}).some(f=>path.basename(f)==='Slamway.exe'));
        console.log('Slamway.exe installed. Game not executed.');
        fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
      }else{
        roster={games:[...bundled.games,{id:'fixture',title:'Test',genre:'Test',repo:'test/repo'}]};
        await run('syncRoster()');
        assert.equal(await run('state.games.length'),roster.games.length);
        roster=null;
        await run('syncRoster()');
        assert(await run('state.manifest.offline && state.games.at(-1).id==="fixture"'));
      }
      console.log('Roster smoke test passed');
      app.exit(0);
    }catch(e){console.error(e);app.exit(1)}
  });
});
setTimeout(()=>app.exit(2),install?240000:45000);
