const {app}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const bundled=require('./games-manifest.json');
const install=process.argv.includes('--install-slamway');
const realFetch=global.fetch;
let roster=bundled;
const files=new Map();
const fixture={id:'fixture',title:'Test',genre:'Test',repo:'test/repo',artSubpath:'Games/Test'};

global.fetch=async(url,options)=>{
  if(String(url).endsWith('/main/games-manifest.json')){
    if(!roster)throw Error('offline');
    return Response.json(roster);
  }
  if(String(url).startsWith('https://api.github.com/repos/test/repo/releases')){
    return Response.json([{tag_name:'v1',assets:[{name:'test.zip',browser_download_url:'https://example.org/test.zip'}]}]);
  }
  const base='https://raw.githubusercontent.com/test/repo/main/Games/Test/';
  if(String(url).startsWith(base)){
    const name=String(url).slice(base.length);
    if(files.has(name))return new Response(files.get(name));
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
        roster={games:[...bundled.games,fixture]};
        await run('syncRoster()');
        assert.equal(await run('state.games.length'),roster.games.length);
        const folder=path.join(__dirname,'game-template','.launcher');
        if(process.argv.includes('--render-template')){
          for(const [name,width,height] of [['icon',640,360],['hero',1920,1080]]){
            const png=await run(`(async()=>{
              const canvas=document.createElement('canvas');
              canvas.width=${width}; canvas.height=${height};
              const image=new Image();
              image.src=placeholder({title:'${name}'});
              await image.decode();
              canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
              return canvas.toDataURL().split(',')[1];
            })()`);
            fs.writeFileSync(path.join(folder,'launcher-'+name+'.png'),Buffer.from(png,'base64'));
          }
        }
        const icon=fs.readFileSync(path.join(folder,'launcher-icon.png'));
        const hero=fs.readFileSync(path.join(folder,'launcher-hero.png'));
        const {imageSize}=require('image-size');
        assert.equal(imageSize(icon).width,640);
        assert.equal(imageSize(hero).width,1920);
        const check=async(card,back,title='Test')=>{
          await run("state.selectedGameId='fixture';syncRoster()");
          const status=await run(`(async()=>{
            const img=document.querySelector('.game-card-outer.active img');
            await img.decode();
            const game=getSelectedGame();
            const bg=byId('heroBg').style.backgroundImage;
            if(!bg.includes('data:image/svg+xml'))throw Error('No default background');
            if(game.heroImage&&!bg.includes(game.heroImage))throw Error('Missing hero');
            if(!game.heroImage&&game.coverImage&&!bg.includes(game.coverImage))throw Error('Missing icon fallback');
            return [img.src.startsWith("data:image/svg+xml") ? "default" : img.naturalWidth,!!game.heroImage,game.title,byId('btnActionLabel').textContent];
          })()`);
          assert.deepEqual(status,[card,back,title,'INSTALL']);
        };
        files.set('.launcher/launcher.json',fs.readFileSync(path.join(folder,'launcher.json')));
        files.set('.launcher/launcher-icon.png',icon);
        files.set('.launcher/launcher-hero.png',hero);
        await check(640,true,'Orbit Rally');
        files.set('.launcher/launcher.json','{broken');
        files.set('.launcher/launcher-icon.png','broken');
        await check('default',true);
        files.set('launcher-icon.png',icon);
        files.set('.launcher/launcher-hero.png','broken');
        await check(640,true);
        files.clear();
        for(const [ext,mime] of [['webp','webp'],['jpg','jpeg']]){
          const encoded=await run(`(()=>{
            const canvas=document.createElement('canvas');
            canvas.width=512;
            return canvas.toDataURL('image/${mime}').split(',')[1];
          })()`);
          files.set('.launcher/launcher-icon.'+ext,Buffer.from(encoded,'base64'));
          await check(512,true);
          files.clear();
        }
        await check('default',false);
        console.log('Dual art, invalid metadata, single-slot and default image tests passed');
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
