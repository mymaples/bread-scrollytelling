/** 断面：撕开的起伏、气孔、内瓤颜色。坐标 q = 面包内部的 (y, z)。依赖 NOISE_GLSL */

export const HOLES = 30; // 大气孔的数量：少而散，密排会让人不适

/** 断面贴图覆盖的范围：(y 最小, z 最小, y 跨度, z 跨度) */
export const CRUMB_AREA = [-0.05, -1.2, 1.3, 2.4] as const;

const area = `vec4(${CRUMB_AREA.map((v) => v.toFixed(3)).join(',')})`;

export const CRUMB_GLSL = /* glsl */ `
uniform float uSide,uRough;
float tearX(vec2 q){return uRough*(.085*vn(vec3(3.5,q*1.7+5.))+.036*vn(vec3(7.,q*4.5))+.010*vn(vec3(1.,q*13.)));}
// 外壳厚度内为 1，内瓤为 0
float crustBand(vec2 q,float edge){float t=.024+.009*vn(vec3(5.,q*7.));return smoothstep(1.-t-.030,1.-t+.012,edge);}
vec2 crumbUv(vec2 q){vec4 a=${area};return ((q-a.xy)/a.zw).yx;}
`;

/** 内瓤的立体结构，只在启动时用来算贴图。依赖 CRUMB_GLSL */
export const FOAM_GLSL = /* glsl */ `
uniform vec4 uHoleAt[${HOLES}];    // 中心 (x,y,z) 与半径
uniform vec4 uHoleShape[${HOLES}]; // 三个方向的拉伸与转角
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
// 到大气孔壁的距离：孔内为负
float bigHoles(vec3 p,float edge){
  p+=.030*vec3(vn(p*4.),vn(p*4.+4.),vn(p*4.+9.))+.009*vec3(vn(p*13.+1.),vn(p*13.+2.),vn(p*13.+6.));
  float m=1.,shrink=.07*smoothstep(.70,.97,edge);
  for(int i=0;i<${HOLES};i++){
    vec3 v=p-uHoleAt[i].xyz; float c=cos(uHoleShape[i].w),s=sin(uHoleShape[i].w);
    v.yz=vec2(c*v.y-s*v.z,s*v.y+c*v.z);
    vec3 r=uHoleShape[i].xyz*uHoleAt[i].w;
    m=smin(m,(length(v/r)-1.)*min(r.x,min(r.y,r.z))+shrink,.010);
  }
  return m;
}
// 中小气孔：疏密随位置变化，靠外壳更密实
float fineHoles(vec3 p,float edge){
  vec3 s=vec3(p.x,p.y*1.2,p.z*.8)+.014*vec3(vn(p*9.),vn(p*9.+4.),vn(p*9.+9.));
  float loose=vn(p*2.6+3.),tight=smoothstep(.75,1.,edge);
  float a=(pore(s*10.+3.3)+.17-.10*loose+.5*tight)/11.;
  float b=(pore(s*23.+1.7)+.07-.07*loose+.14*tight)/25.;
  float c=(pore(s*52.+5.1)+.02)/56.;
  return smin(smin(a,b,.004),c,.003);
}
// 正=面包，负=空
float foam(vec3 p,vec2 q,float edge,float solid){
  float body=uSide*(p.x-tearX(q));
  body+=.0030*vn(vec3(p.x*30.,q.x*26.,q.y*70.))+.0016*vn(p*95.);   // 撕开的细纤维
  float holes=min(bigHoles(p,edge),fineHoles(p,edge))+.2*solid;
  return smin(body,holes,.011);
}
// 从撕面往里走，直到碰到孔壁；返回深度
float sink(vec2 q,float edge,float solid){
  float x0=tearX(q),t=-.012;
  for(int i=0;i<48;i++){float f=foam(vec3(x0+uSide*t,q),q,edge,solid);if(f>-.0004)break;t+=max(-f*.75,.0006);}
  return min(t,.2);
}
`;

/** 第一步：每个点的朝向与深度 */
export const FOAM_PASS = /* glsl */ `
  vec2 q=vQ; float solid=crustBand(q,vR),t=sink(q,vR,solid),e=.0016;
  vec3 p=vec3(tearX(q)+uSide*t,q);
  float f=foam(p,q,vR,solid);
  vec3 n=vec3(foam(p+vec3(e,0,0),q,vR,solid)-f,
              foam(p+vec3(0,e,0),q+vec2(e,0),vR,solid)-f,
              foam(p+vec3(0,0,e),q+vec2(0,e),vR,solid)-f);
  gl_FragColor=vec4(-normalize(n),t>0.?.11*(1.-exp(-t/.11)):t);`; // 太深的洞收浅，免得成了黑窟窿

/** 第二步：按周围的高低算出每个点能见到多少光 */
export const SHADE_PASS = /* glsl */ `
  vec4 here=texture2D(uFoam,crumbUv(vQ)); float seen=0.;
  for(int i=0;i<16;i++){
    float a=(float(i)+.5)*.3926991,high=0.,r=.0035; vec2 d=vec2(cos(a),sin(a));
    for(int j=0;j<9;j++){
      high=max(high,(here.w-texture2D(uFoam,crumbUv(vQ+d*r)).w)/r*(1.-smoothstep(.08,.16,r)));
      r*=1.5;
    }
    seen+=1./(1.+high*high);
  }
  gl_FragColor=vec4(here.yz,seen/16.,here.w);`;

export const CRUMB_COLOR = /* glsl */ `
  vec2 q=vP.yz; float solid=crustBand(q,vR);
  vec4 foamed=texture2D(uCrumb,crumbUv(q));                       // 朝向 yz、受光、深度
  float light=foamed.z,tone=.5+.5*fbm(vec3(4.,q*3.));
  vec3 col=lin(mix(vec3(.990,.865,.680),vec3(.998,.920,.780),tone));
  col*=pow(vec3(mix(.16,1.,light)),vec3(.44,.74,1.18));              // 光在奶油色孔壁间反弹：暗处偏暖，不发黑
  col=mix(col,col*vec3(.96,.82,.60),smoothstep(.80,.97,vR)*.8);   // 靠近外壳偏黄
  float rind=clamp((vR-.965)/.035,0.,1.);
  col=mix(col,mix(lin(vec3(.80,.55,.27)),lin(vec3(.47,.25,.10)),rind),solid);
  col*=mix(.45,1.,smoothstep(0.,.13,q.x));                        // 贴着台面处变暗
  gLight=light; gSolid=solid;
  diffuseColor.rgb=col;`;

export const CRUMB_ROUGHNESS = /* glsl */ `
  float roughnessFactor=.86;`;

export const CRUMB_NORMAL = /* glsl */ `
  {vec2 s=foamed.xy*.74;                                          // 略微放平：松软的东西明暗过渡柔
   normal=normalize(normalMatrix*vec3(-uSide*sqrt(max(.04,1.-dot(s,s))),s));}`;

/** 内瓤透光：光在里面散开，暗部不会死黑 */
export const CRUMB_GLOW = /* glsl */ `
  totalEmissiveRadiance+=lin(vec3(1.,.80,.52))*.11*mix(.35,1.,gLight)*smoothstep(0.,.25,q.x)*(1.-gSolid);`;
