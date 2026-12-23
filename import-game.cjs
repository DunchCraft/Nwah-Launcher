const fs=require('node:fs');
const {validateRoster}=require('./roster.cjs');
const file=require.resolve('./games-manifest.json');
const manifest=require(file);

async function importGame(input,title,genre='Indie',executable=''){
  if(!input||!title)throw Error('Usage: npm run import-game -- <GitHub URL> <title> [genre] [entry file]');
  const url=new URL(input.includes('://')?input:'https://github.com/'+input);
  const [owner,project,section,mode,tag,filename,...extra]=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if(url.hostname!=='github.com'||!owner||!project||extra.length||
    (section && (section!=='releases'||(mode&&!['download','tag'].includes(mode)))))
    throw Error('Expected a GitHub repository, release tag or release ZIP URL');
  const repo=owner+'/'+project.replace(/\.git$/,'');
  const id=title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const game={id,title,genre,repo,delivery:'github-release',launchType:'auto',executable};
  const existing=manifest.games.find(g=>g.id===id);
  if(existing && existing.repo!==repo)throw Error('Game ID already used by another repository');
  const endpoint='https://api.github.com/repos/'+repo;
  async function read(path){
    const response=await fetch(endpoint+path);
    if(!response.ok)throw Error('GitHub '+response.status+' '+path);
    return response.json();
  }
  const release=await read('/releases/'+(tag?'tags/'+encodeURIComponent(tag):'latest'));
  const zips=release.assets.filter(a=>/\.zip$/i.test(a.name)&&(!filename||a.name===filename));
  if(zips.length!==1)throw Error('Supply the full URL of one Windows ZIP asset');
  game.branch=(await read('')).default_branch;
  if(tag)game.releaseTag=tag;
  game.assetName=zips[0].name;
  game.assetKeyword=game.assetName;
  if(existing){
    delete existing.releaseTag;
    if(!executable)delete game.executable;
    if(existing.launchType)game.launchType=existing.launchType;
    Object.assign(existing,game);
  }else manifest.games.push(game);
  validateRoster(manifest);
  if(!process.argv.includes('--dry-run'))fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
  console.log(id,repo,tag||'latest',game.assetName);
}

importGame(...process.argv.slice(2).filter(arg=>arg!=='--dry-run')).catch(e=>{
  console.error(e.message);
  process.exitCode=1;
});
