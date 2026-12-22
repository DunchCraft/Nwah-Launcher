const fs=require('fs');
const owner=process.argv[2];
if(!/^[a-z0-9-]+$/i.test(owner||''))throw Error('Supply GitHub owner');
const pkg=require('./package.json');
pkg.nwahOwner=owner;
pkg.build.publish=[{provider:'github',owner,repo:'Nwah-Launcher',releaseType:'release'}];
fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
