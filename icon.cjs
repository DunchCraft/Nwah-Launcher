const fs=require('fs'),n=256,b=Buffer.alloc(62+4*n*n+n*n/8);
for(const [i,v] of [[2,1],[4,1],[10,1],[12,32],[34,1],[36,32]])b.writeUInt16LE(v,i);
for(const [i,v] of [[14,b.length-22],[18,22],[22,40],[26,n],[30,n*2],[42,4*n*n]])b.writeUInt32LE(v,i);
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const u=Math.abs(x-127.5),v=Math.abs(y-127.5),r=Math.max(u,u*.5+v*.866);
 const t=x/n,stroke=(r>88&&r<105)||(r>58&&r<70)||r<28;
 b.set(stroke?[247-56*t,85+127*t,168-123*t,255]:[24,17,14,r<109?255:0],62+4*(x+n*y));
}
fs.mkdirSync('build',{recursive:true});
fs.writeFileSync('build/icon.ico',b);
