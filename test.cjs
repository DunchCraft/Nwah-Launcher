const fs=require('fs'),path=require('path'),assert=require('assert'),s=fs.readFileSync('main.js','utf8');
eval(s.slice(s.indexOf('function swap'),s.indexOf("handle('game:installOrUpdate")));
const d=fs.mkdtempSync('swap-test-');
process.chdir(d);
try{
 fs.mkdirSync('live/Saves',{recursive:true});
 fs.writeFileSync('live/Saves/a','ok');
 fs.mkdirSync('next');
 const rename=fs.renameSync;
 fs.renameSync=(a,b)=>{if(a==='next')throw Error('locked');rename(a,b)};
 assert.throws(()=>swap('next','live','bak/old'),/locked/);
 fs.renameSync=rename;
 assert(fs.existsSync('live/Saves/a'));
 swap('next','live','bak/old');
 assert(fs.existsSync('live/Saves/a'));
}finally{process.chdir('..');fs.rmSync(d,{recursive:true})}

const http=require('http'),loadSettings=()=>({isolate:true}),activeLocalServers=new Map();
eval(s.slice(s.indexOf('const MIME_TYPES'),s.indexOf("ipcMain.on('window:minimize")));
(async()=>{
 const root=fs.mkdtempSync(path.resolve('web-test-'));
 fs.writeFileSync(path.join(root,'demo.wasm.br'),'test');
 const {server,baseUrl}=await startLocalWebServer(root);
 try{
 const r=await fetch(baseUrl+'/demo.wasm.br',{method:'HEAD'});
 assert.equal(r.headers.get('content-type'),'application/wasm');
 assert.equal(r.headers.get('content-encoding'),'br');
 }finally{server.close();fs.rmSync(root,{recursive:true})}
})();

const {validateRoster,releaseAsset}=require('./roster.cjs');
const roster=validateRoster(require('./games-manifest.json'));
const first=roster.games[0];
assert.throws(()=>validateRoster({games:[first,first]}));
assert.throws(()=>validateRoster({games:[]}));
const target={assetName:'Slamway-Windows.zip'};
const other={name:'WrongGame.zip'};
assert.throws(()=>releaseAsset(target,{assets:[other]}));
assert.equal(releaseAsset(target,{assets:[other,{name:target.assetName}]}).name,target.assetName);

const {metadata,validateImage,cachedArt}=require('./artwork.cjs');
const sample=require('./game-template/.launcher/launcher.json');
assert.deepEqual(metadata(sample),sample);
assert.throws(()=>metadata(null));
assert.throws(()=>validateImage(Buffer.from('bad'),'launcher-hero.png'));
const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'nwah-art-'));
try {
 const game={repo:'a/b',branch:'main'};
 const source=JSON.stringify(['a/b','main',null]);
 fs.writeFileSync(path.join(dir,'art-meta.json'),JSON.stringify({source,page:sample,coverImage:'launcher-icon.png',heroImage:'launcher-hero.png'}));
 fs.writeFileSync(path.join(dir,'launcher-icon.png'),'bad');
 assert.deepEqual(cachedArt(dir,game),sample);
 assert.deepEqual(cachedArt(dir,{...game,branch:'other'}),{});
 const {imageSize}=require('image-size');
 for(const [name,width,height] of [['icon',640,360],['hero',1920,1080]]){
   const data=fs.readFileSync('game-template/.launcher/launcher-'+name+'.png');
   const dims=imageSize(data);
   assert.deepEqual([dims.width,dims.height,dims.type],[width,height,'png']);
 }
} finally {fs.rmSync(dir,{recursive:true,force:true})}
