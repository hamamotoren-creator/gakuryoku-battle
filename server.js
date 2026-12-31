const http=require('http'),fs=require('fs'),crypto=require('crypto');
const questions=require('./questions.json'),rooms=new Map();
const shuffle=a=>a.map(x=>[Math.random(),x]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);

function state(r,p){
  return {
    code:r.code,
    players:r.players.map(x=>({
      name:x.name,
      count:x.answers.length,
      ...(r.players.length===2&&r.players.every(y=>y.answers.length===100)?{
        score:x.answers.filter((a,i)=>a===r.q[i][2]).length,
        subjects:[...new Set(r.q.map(q=>q[0]))].map(s=>[s,x.answers.filter((a,i)=>r.q[i][0]===s&&a===r.q[i][2]).length])
      }:{})
    })),
    index:p.answers.length,
    question:r.players.length===2&&p.answers.length<100?{
      subject:r.q[p.answers.length][0],
      text:r.q[p.answers.length][1],
      options:r.options[p.answers.length]
    }:null,
    done:r.players.length===2&&r.players.every(x=>x.answers.length===100)
  };
}

http.createServer(async(req,res)=>{
  const send=(n,v)=>{
    res.writeHead(n,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(v));
  };

  try{
    const pathname=new URL(req.url,'http://localhost').pathname;

    if(pathname==='/'||pathname==='/index.html'||pathname==='/public/index.html'){
      const html=fs.readFileSync(__dirname+'/public/index.html');
      res.writeHead(200,{
        'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'no-store'
      });
      return res.end(html);
    }

    if(pathname!='/api'||req.method!=='POST'){
      return send(404,{error:'ページが見つかりません'});
    }

    let b='';
    for await(const c of req){
      b+=c;
      if(b.length>8192)return send(413,{error:'入力が長すぎます'});
    }

    const d=JSON.parse(b);
    let r=rooms.get(String(d.code||'').toUpperCase()),p;

    if(d.action==='create'){
      let code;
      do{
        code=crypto.randomBytes(3).toString('hex').toUpperCase();
      }while(rooms.has(code));

      const q=shuffle([...new Set(questions.map(x=>x[0]))].flatMap(s=>shuffle(questions.filter(x=>x[0]===s)).slice(0,20)));

      r={code,q,options:q.map(x=>shuffle(x.slice(2))),players:[]};
      rooms.set(code,r);
    }

    if(!r)return send(404,{error:'ルームがありません'});

    if(['create','join'].includes(d.action)){
      if(r.players.length>=2)return send(409,{error:'満員です'});
      p={
        name:String(d.name||'プレイヤー').slice(0,24),
        token:crypto.randomUUID(),
        answers:[]
      };
      r.players.push(p);
      return send(200,{token:p.token,...state(r,p)});
    }

    p=r.players.find(x=>x.token===d.token);
    if(!p)return send(403,{error:'参加情報がありません'});

    if(d.action==='answer'){
      let i=p.answers.length;
      if(r.players.length!==2||i>=100||d.index!==i||!r.options[i].includes(d.answer)){
        return send(400,{error:'解答できません'});
      }
      p.answers.push(d.answer);
    }

    return send(200,state(r,p));

  }catch(e){
    console.error(e);
    send(500,{error:'サーバーエラー'});
  }
}).listen(process.env.PORT||3000,'0.0.0.0');
