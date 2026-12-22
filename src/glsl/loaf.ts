/** 面包外形与表皮。形状和上色公式来自已认可的小样，不要随意改动。 */

/** 方向 d（单位向量）→ 面包表面上的点；依赖 NOISE_GLSL */
export const LOAF_GLSL = /* glsl */ `
uniform float uRise,uOpen,uBake,uCrust;
uniform float uSlack,uUncut; // 没发好、没割到的程度；不设就是 0：已发好、已割完
void score(vec3 d,out float s,out float w,out float env,out float inside){
  float c=.25-.26*d.x*d.x+.02*vs1(d.x*5.,vec2(1.,3.))+.006*vn(vec3(d.x*21.,1.,3.));
  s=d.z-c;
  env=pow(max(0.,1.-sq(d.x/.86)),.6)*smoothstep(.05,.35,d.y);
  if(uUncut>0.)env*=smoothstep(0.,.10,d.x+1.-1.9*uUncut);          // 刀从右往左走，右边先开
  w=max(env*mix(.050,.43,uOpen)*(1.+.16*vs1(d.x*4.,vec2(9.,0.))+.07*vn(vec3(d.x*15.,9.,0.))),1e-3);
  inside=smoothstep(-.012,.012,s)*(1.-smoothstep(w-.022,w+.006,s))*smoothstep(.02,.2,env);
}
float crackle(vec3 d){float a=vn(d*8.5+.5*vn(d*15.)+3.);return (1.-smoothstep(.0,.13,abs(a)))*smoothstep(.15,.65,vn(d*4.+6.));}
// 耳朵边缘为 0，裂口底为 1：参差的撕裂斜坡。坡太陡的话，按方向取的噪声会被拉成竖条纹
float torn(vec3 d,float s,float env){
  if(s<-.07)return 0.; if(s>.30)return 1.;                      // 离裂口远的地方结果已定，省掉查表
  float run=mix(mix(.008,.03,uOpen),.165+.060*vn(vec3(d.x*7.,2.,6.)),env*uOpen);             // 没张开时只是一道刀口
  float t=(s+uOpen*env*(.024*vn(vec3(d.x*6.,s*16.,1.))+.009*vn(vec3(d.x*13.,s*38.,4.))))/run;
  return smoothstep(-.08,1.,t+.03*vn(vec3(d.x*22.,s*60.,7.)));
}
// 生面团表面的细小气泡，零散几处
float blister(vec3 d){return (1.-smoothstep(-.34,.05,pore(d*10.+1.3)))*smoothstep(-.05,.45,vn(d*3.3+2.));}
float relief(vec3 d){
  float s,w,env,ins; score(d,s,w,env,ins);
  float h=0.;
  if(env>0.){                                                     // 割口以外不必算
  float down=torn(d,s,env),keep=1.-smoothstep(0.,.35,down);       // 只沿横向变化的起伏留在边缘，否则会在坡上拖成竖褶
  float lip=exp(-s*s/.006)*env*uOpen*(.062+.022*vs1(d.x*6.,vec2(4.,2.))+.010*keep*vn(vec3(d.x*24.,4.,2.)));
  float k=clamp(s/w,0.,1.);
  float inner=env*mix(-mix(.052,.085,uOpen),0.,smoothstep(0.,.75,k))+env*uOpen*.035*sin(3.1416*k);
  inner+=ins*uOpen*(.020*smoothstep(.03,.17,s)*vn(vec3(d.x*17.,s*6.,5.))+.011*vn(d*33.)+.005*vn(d*71.));
  inner+=.010*exp(-sq((s-w)/.018))*env*uOpen;
  h=mix(lip,inner,down);
  }
  if(uSlack>0.)h+=uSlack*(.030*vn(d*1.5+5.)+.006*vn(d*4.3+1.))*smoothstep(-.3,.2,d.y);   // 松弛时软塌不匀
  float skin=(1.-ins)*smoothstep(-.45,0.,d.y);
  h+=.050*mix(.30,1.,uRise)*vs(d*1.9+2.)+.012*vn(d*5.2);          // 生面团更圆润，没有棱
  if(skin>0.){
  h+=skin*mix(.0,.0026,uCrust)*sin(acos(clamp(d.y,-1.,1.))*46.+vn(d*3.)*1.2);
  h+=skin*uCrust*(.0052*smoothstep(.12,.7,vn(d*21.))+.0022*vn(d*47.)-.0022*crackle(d));
  h+=skin*mix(.0003,.0010,uCrust)*vn(d*95.);
  if(uCrust<1.)h+=skin*(1.-uCrust)*.0050*(1.-.8*uSlack)*blister(d);
  }
  return h;
}
vec3 surf(vec3 d){
  float H=mix(.56,.90,uRise),B=.24;
  vec3 R=vec3(mix(1.40,1.36,uRise),d.y>0.?H:B,mix(1.02,.98,uRise));
  R*=1.-uSlack*vec3(.17,d.y>0.?.30:0.,.13);
  vec3 p=d*R;
  p+=normalize(d/R)*relief(d);
  p.y=max(p.y,-.12)+.12;
  return p;
}`;

/** 烘烤程度 → 颜色；依赖 LOAF_GLSL */
export const CRUST_GLSL = /* glsl */ `
  vec3 lin(vec3 c){return pow(c,vec3(2.2));}
  vec3 ramp(float b){
    vec3 c=lin(vec3(.925,.865,.755));
    c=mix(c,lin(vec3(.925,.775,.530)),smoothstep(.04,.26,b));
    c=mix(c,lin(vec3(.850,.560,.235)),smoothstep(.22,.48,b));
    c=mix(c,lin(vec3(.720,.425,.150)),smoothstep(.44,.70,b));
    c=mix(c,lin(vec3(.520,.270,.095)),smoothstep(.66,.92,b));
    c=mix(c,lin(vec3(.235,.115,.055)),smoothstep(.90,1.18,b));
    return c;}
  float gFlour,gIn,gB,gAO,gTorn;
  // 撕裂面的粗细起伏：按真实位置取，坡上不拉伸；横向舒展些，斜看时才不会挤成竖纹
  float shred(vec3 p){p.x*=.55; return .55*vn(p*15.)+.30*vn(p*34.+3.)+.16*vn(p*78.+8.)+.16*smoothstep(-.25,.35,pore(p*17.+2.));}`;

export const CRUST_COLOR = /* glsl */ `
  vec3 d=normalize(vD); float s,w,env; score(d,s,w,env,gIn);
  float lip=exp(-s*s/.0022)*env*(1.-smoothstep(-.004,.010,s));
  float n1=fbm(d*3.1+5.),n2=vn(d*21.),n3=vn(d*57.),ck=crackle(d)*uCrust;
  float ex=.60+.22*smoothstep(-.1,.8,d.y)+.50*lip*uOpen+.34*n1+.12*smoothstep(.1,.7,n2)+.05*n3;
  ex-=.20*(1.-smoothstep(-.4,.2,d.y));
  float k=clamp(s/w,0.,1.);
  float exIn=.34+.22*k+.22*vn(vec3(d.x*17.,s*6.,5.))+.16*vn(d*33.)+.08*n3;
  gB=uBake*mix(ex,exIn,gIn)*1.08;
  float down=torn(d,s,env);
  gTorn=smoothstep(.01,.10,down)*(1.-smoothstep(.45,1.,down))*smoothstep(.05,.35,env)*uOpen;
  float sh=gTorn>0.?shred(vP):0.;
  float edge=1.-smoothstep(.01,.20,down+.14*sh);                  // 只有最上沿烤焦
  gB=mix(gB,uBake*(mix(.36,.44,down)+.17*sh+.40*edge),gTorn);
  vec3 col=ramp(gB);
  col=mix(col,col*vec3(.50,.40,.34),ck*.22*(1.-gIn));
  float ring=smoothstep(-.1,.95,sin(acos(clamp(d.y,-1.,1.))*46.+vn(d*3.)*1.2));
  float dust=smoothstep(-.22,.50,.8*fbm(d*5.)+.40*vn(d*29.)+.38*vn(d*83.)+.1);
  gFlour=(1.-gIn)*(.10+.90*ring)*dust*smoothstep(-.35,.2,d.y)*(1.-lip*.9)*(1.-.6*ck)*mix(.55,.66,uBake);
  col=mix(col,lin(mix(vec3(.96,.93,.87),vec3(.90,.80,.66),uBake)),gFlour);
  gAO=mix(1.,mix(.42,1.,smoothstep(0.,.45,k)),gIn*max(uOpen,.75))*mix(.10,1.,smoothstep(-.42,.12,d.y));
  gAO=mix(gAO,mix(.95,.68,down)*(.90+.22*sh),gTorn);
  diffuseColor.rgb=col*gAO;`;

export const CRUST_ROUGHNESS = /* glsl */ `
  float roughnessFactor=mix(mix(.66,.50,smoothstep(.35,.85,gB)),.95,max(gFlour,gIn*.6))+.08*n2;`;

export const CRUST_NORMAL = /* glsl */ `
  {vec3 t1=normalize(cross(d,abs(d.y)<.9?vec3(0,1,0):vec3(1,0,0))),t2=cross(d,t1);
   float e=clamp(length(fwidth(d))*.7,.0016,.012);
   vec3 o=surf(d),a=surf(normalize(d+t1*e))-o,b=surf(normalize(d+t2*e))-o;
   vec3 n=normalize(cross(a,b));
   if(gTorn>.01){
     float h=.0025,f=shred(vP);
     vec3 g=vec3(shred(vP+vec3(h,0,0)),shred(vP+vec3(0,h,0)),shred(vP+vec3(0,0,h)))-f;
     g*=gTorn*.018/h; n=normalize(n-g+n*dot(g,n));
   }
   normal=normalize(normalMatrix*n);}`;


/** 生面团：湿润、微微透光。uThrough 是透过来的光，uFrom 是它的方向；依赖 CRUST_COLOR 已算出 gB */
export const DOUGH_COLOR = /* glsl */ `
  float raw=1.-smoothstep(.06,.50,gB),wet=raw*(1.-min(1.,gFlour*1.6));
  diffuseColor.rgb*=mix(vec3(1.),vec3(.80,.70,.55),wet);                                   // 湿面团偏奶油色，衬出面粉
  if(raw>0.)diffuseColor.rgb*=1.-.10*raw*smoothstep(.1,.6,vn(d*7.+9.));`;

export const DOUGH_ROUGHNESS = CRUST_ROUGHNESS + /* glsl */ `
  roughnessFactor=mix(roughnessFactor,.36+.10*n2,wet);`;

export const DOUGH_GLOW = /* glsl */ `
  {float rim=1.-saturate(dot(normal,normalize(vViewPosition)));
   float toFire=saturate(.45+.55*dot(normal,normalize((viewMatrix*vec4(uFrom,0.)).xyz)));
   vec3 through=uThrough*(.045+.16*rim*rim+(.16+.75*rim*rim*rim)*toFire);   // 光从背后透过面团边缘
   totalEmissiveRadiance+=diffuseColor.rgb*through*mix(.14,1.,raw);}`;
