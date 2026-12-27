// The slow half of Kokoro's decoder: eight residual blocks of long 1-D filters, done through 64-point Fourier
// transforms with three real matrix products per frequency. About a fifth of the multiplications of doing it directly.
#include <wasm_simd128.h>
#include <stdint.h>
typedef v128_t V; typedef uint8_t u8;
#define EX(n) __attribute__((export_name(#n)))
#define N 64
#define LD(p) wasm_v128_load(p)
#define ST(p,v) wasm_v128_store(p,v)
#define S1 wasm_f32x4_splat
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#ifdef __wasm_relaxed_simd__
#define MA(a,b,c) __builtin_wasm_relaxed_madd_f32x4(b,c,a)
#else
#define MA(a,b,c) ADD(a,MUL(b,c))
#endif
#define MAXT 8
#define SLAB 60
static float tw[2*N];                      // cos, sin of 2*pi*i/64, filled in by JS
EX(twiddles) float* twiddles(void){return tw;}

// ---- jobs shared between threads
typedef struct { int C,K,d; float s,z; const u8*w; const float *bias,*alpha; } Conv;
static struct { int op,count,T,C,P,nb,j0,VR,L,pad; const Conv*c; const float*src,*src2; float*dst,*X,*Y; const float*ada; } J;
static _Atomic int gen, next, done; static int threads=1; static int vr=5;
static float *scratch[MAXT];               // per thread
static void work(int op,int i,int t);
static void drain(int t){ for(;;){int i=__c11_atomic_fetch_add(&next,1,__ATOMIC_RELAXED); if(i>=J.count) break; work(J.op,i,t);} }
static void par(int op,int count){
  J.op=op;J.count=count;
  if(threads==1){for(int i=0;i<count;i++)work(op,i,0);return;}
  __c11_atomic_store(&done,0,__ATOMIC_RELAXED);__c11_atomic_store(&next,0,__ATOMIC_RELAXED);
  __c11_atomic_fetch_add(&gen,1,__ATOMIC_SEQ_CST);__builtin_wasm_memory_atomic_notify((int*)&gen,MAXT);
  drain(0);
  int spin=0,d; while((d=__c11_atomic_load(&done,__ATOMIC_ACQUIRE))<threads-1) if(++spin>4000) __builtin_wasm_memory_atomic_wait32((int*)&done,d,-1);
}
EX(helper) void helper(int t){
  int g=0;                                 // every job must be answered, so count them rather than sampling
  for(;;){ int spin=0; while(__c11_atomic_load(&gen,__ATOMIC_ACQUIRE)==g) if(++spin>20000) __builtin_wasm_memory_atomic_wait32((int*)&gen,g,-1);
    g++; if(J.op<0) return; drain(t);
    if(__c11_atomic_fetch_add(&done,1,__ATOMIC_ACQ_REL)==threads-2) __builtin_wasm_memory_atomic_notify((int*)&done,1); }
}
EX(setup) void setup(int t,int v,float*mem){ threads=t;vr=v; for(int i=0;i<t;i++) scratch[i]=mem+i*(1<<18); }   // 1 MB each

// ---- 64-point complex transform, four at a time; sg=+1 forward, -1 backward
static inline void r4(V*ar,V*ai,V*br,V*bi,int n,int s,float sg){
  int q=n/4; V g=S1(sg);
  for(int p=0;p<q;p++){ int k=N/n*p; V c1=S1(tw[2*k]),s1=S1(-sg*tw[2*k+1]),c2=S1(tw[4*k]),s2=S1(-sg*tw[4*k+1]),c3=S1(tw[(6*k)%(2*N)]),s3=S1(-sg*tw[(6*k)%(2*N)+1]);
    for(int i=0;i<s;i++){ int a=i+s*p,b=a+s*q,c=b+s*q,d=c+s*q,o=i+4*s*p;
      V apr=ADD(ar[a],ar[c]),api=ADD(ai[a],ai[c]),amr=SUB(ar[a],ar[c]),ami=SUB(ai[a],ai[c]);
      V bpr=ADD(ar[b],ar[d]),bpi=ADD(ai[b],ai[d]),bmr=MUL(g,SUB(ar[b],ar[d])),bmi=MUL(g,SUB(ai[b],ai[d]));
      br[o]=ADD(apr,bpr);bi[o]=ADD(api,bpi);
      V r=ADD(amr,bmi),m=SUB(ami,bmr); br[o+s]=SUB(MUL(r,c1),MUL(m,s1));bi[o+s]=ADD(MUL(r,s1),MUL(m,c1));
      r=SUB(apr,bpr);m=SUB(api,bpi); br[o+2*s]=SUB(MUL(r,c2),MUL(m,s2));bi[o+2*s]=ADD(MUL(r,s2),MUL(m,c2));
      r=SUB(amr,bmi);m=ADD(ami,bmr); br[o+3*s]=SUB(MUL(r,c3),MUL(m,s3));bi[o+3*s]=ADD(MUL(r,s3),MUL(m,c3)); } }
}
static void fft(V*re,V*im,float sg){ V r[N],m[N]; r4(re,im,r,m,64,1,sg); r4(r,m,re,im,16,4,sg); r4(re,im,r,m,4,16,sg); for(int i=0;i<N;i++){re[i]=r[i];im[i]=m[i];} }

// matrices in X are numbered 0: bin 0, 1: bin 32, then for f=1..31 the triple (re+im, re, im); in Y the pair (re, im)
#define XM(m) (J.X+(int64_t)(m)*J.C*J.P*J.VR*4)
#define YM(m) (J.Y+(int64_t)(m)*J.C*J.P*J.VR*4)

static void forward(int c,int t){          // one input channel: cut into pieces, transform
  const Conv*q=J.c; int d=q->d,nb=J.nb,L=J.L,T=J.T,w=J.VR*4; float*row=scratch[t]; 
  const float*src=J.src+(int64_t)c*T; V re[N],im[N]; float a[N][8];
  for(int b=0;b<J.P*w;b+=8){
    for(int l=0;l<8;l++){ int j=J.j0+b+l; 
      if(j>=nb*d){for(int n=0;n<N;n++)a[n][l]=0;continue;}
      int at=j/nb+d*(j%nb)*L-J.pad;        // where this piece starts in the signal
      if(at>=0&&at+d*(N-1)<T) for(int n=0;n<N;n++)a[n][l]=src[at+d*n];
      else for(int n=0;n<N;n++){int x=at+d*n;a[n][l]=x>=0&&x<T?src[x]:0;} }
    for(int n=0;n<N;n++){re[n]=LD(a[n]);im[n]=LD(a[n]+4);}
    fft(re,im,1);
    V h=S1(.5f);
    for(int v=0;v<2;v++){ int bv=b/4+v,p=bv/J.VR,u=bv%J.VR; int64_t off=((int64_t)p*J.C+c)*w+u*4;
      if(p>=J.P)break;
      ST(XM(0)+off,v?im[0]:re[0]); ST(XM(1)+off,v?im[32]:re[32]);
      for(int f=1;f<32;f++){ int g=N-f; V r,m;
        if(!v){r=MUL(h,ADD(re[f],re[g]));m=MUL(h,SUB(im[f],im[g]));} else {r=MUL(h,ADD(im[f],im[g]));m=MUL(h,SUB(re[g],re[f]));}
        float*x=XM(3*f-1)+off; int64_t st=(int64_t)J.C*J.P*w; ST(x,ADD(r,m));ST(x+st,r);ST(x+2*st,m); } } }
}
static void backward(int c,int t){         // one output channel: transform back, keep the clean part of each piece
  const Conv*q=J.c; int d=q->d,nb=J.nb,L=J.L,T=J.T,w=J.VR*4; float*dst=J.dst+(int64_t)c*T; V re[N],im[N]; float a[N][8]; V bi=S1(q->bias[c]);
  for(int b=0;b<J.P*w;b+=8){ V yr[2][33],yi[2][33];
    for(int v=0;v<2;v++){ int bv=b/4+v,p=bv/J.VR,u=bv%J.VR; int64_t off=((int64_t)p*J.C+c)*w+u*4; V z=S1(0);
      if(p>=J.P){for(int f=0;f<33;f++)yr[v][f]=yi[v][f]=z;continue;}
      yr[v][0]=LD(YM(0)+off);yr[v][32]=LD(YM(1)+off);yi[v][0]=yi[v][32]=z;
      for(int f=1;f<32;f++){yr[v][f]=LD(YM(2*f)+off);yi[v][f]=LD(YM(2*f+1)+off);} }
    for(int f=0;f<=32;f++){re[f]=SUB(yr[0][f],yi[1][f]);im[f]=ADD(yi[0][f],yr[1][f]); if(f&&f<32){re[N-f]=ADD(yr[0][f],yi[1][f]);im[N-f]=SUB(yr[1][f],yi[0][f]);}}
    fft(re,im,-1);
    for(int n=0;n<L;n++){ST(a[n],ADD(re[n],bi));ST(a[n]+4,ADD(im[n],bi));}
    for(int l=0;l<8;l++){ int j=J.j0+b+l; if(j>=nb*d)break; int at=j/nb+d*(j%nb)*L;
      if(at+d*(L-1)<T) for(int n=0;n<L;n++)dst[at+d*n]=a[n][l]; else for(int n=0;n<L&&at+d*n<T;n++)dst[at+d*n]=a[n][l]; } }
}

// 4 output rows by R vectors of pieces
#define KERN(R) static void kern##R(int C,const float*W,const float*X,V*o){ V a[4][R]; for(int i=0;i<4;i++)for(int r=0;r<R;r++)a[i][r]=S1(0); \
  for(int c=0;c<C;c++){ V x[R]; _Pragma("unroll") for(int r=0;r<R;r++)x[r]=LD(X+r*4); X+=R*4; \
    _Pragma("unroll") for(int i=0;i<4;i++){V w=wasm_v128_load32_splat(W+i); _Pragma("unroll") for(int r=0;r<R;r++)a[i][r]=MA(a[i][r],w,x[r]);} W+=4; } \
  for(int i=0;i<4;i++)for(int r=0;r<R;r++)o[i*R+r]=a[i][r]; }
KERN(3) KERN(4) KERN(5)
static inline void kern(int C,const float*W,const float*X,V*o){ if(J.VR==3)kern3(C,W,X,o); else if(J.VR==4)kern4(C,W,X,o); else kern5(C,W,X,o); }

static void bins(int f,int t){             // frequencies f and 32-f for every output channel
  const Conv*q=J.c; int C=J.C,K=q->K,K4=(K+3)/4,w=J.VR*4,R=J.VR; float*B=scratch[t]; float s=q->s/N;
  V cs[12],sn[12]; float zer=0,zei=0,zor=0,zoi=0;
  for(int k=0;k<K4*4;k++){float c=tw[2*(f*k%N)]*s,i=tw[2*(f*k%N)+1]*s; cs[k]=S1(c);sn[k]=S1(i); if(k&1){zor+=c;zoi+=i;}else{zer+=c;zei+=i;}}
  V ZER=S1(zer*q->z),ZEI=S1(zei*q->z),ZOR=S1(zor*q->z),ZOI=S1(zoi*q->z);
  float*W[6]; for(int i=0;i<6;i++)W[i]=B+i*C*4;
  int one=f==0,mid=f==16; int64_t st=(int64_t)C*J.P*w;
  for(int op=0;op<C/4;op++){
    const u8*wp=q->w+(int64_t)op*C*K4*16;
    for(int c=0;c<C;c++){ V er=S1(0),ei=er,or=er,oi=er;
      for(int k=0;k<K4;k++,wp+=16){ V b=LD(wp),l=wasm_u16x8_extend_low_u8x16(b),h=wasm_u16x8_extend_high_u8x16(b);
        V a0=wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(l)),a1=wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(l)),a2=wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(h)),a3=wasm_f32x4_convert_i32x4(wasm_u32x4_extend_high_u16x8(h));
        int j=k*4; er=MA(MA(er,a0,cs[j]),a2,cs[j+2]);ei=MA(MA(ei,a0,sn[j]),a2,sn[j+2]);or=MA(MA(or,a1,cs[j+1]),a3,cs[j+3]);oi=MA(MA(oi,a1,sn[j+1]),a3,sn[j+3]); }
      er=SUB(er,ZER);ei=SUB(ei,ZEI);or=SUB(or,ZOR);oi=SUB(oi,ZOI);
      V r=ADD(er,or),i=ADD(ei,oi); 
      if(one){ST(W[0]+c*4,r);ST(W[1]+c*4,SUB(er,or));continue;}
      ST(W[0]+c*4,r);ST(W[1]+c*4,SUB(i,r));ST(W[2]+c*4,ADD(r,i));
      if(!mid){r=SUB(er,or);i=SUB(oi,ei);ST(W[3]+c*4,r);ST(W[4]+c*4,SUB(i,r));ST(W[5]+c*4,ADD(r,i));} }
    for(int p=0;p<J.P;p++){ int64_t xo=(int64_t)p*C*w,yo=((int64_t)p*C+op*4)*w; V k1[20],k2[20],k3[20];
      if(one){ for(int m=0;m<2;m++){kern(C,W[m],XM(m)+xo,k1); float*y=YM(m)+yo; for(int i=0;i<4*R;i++)ST(y+i*4,k1[i]);} continue; }
      for(int h=0;h<(mid?1:2);h++){ int g=h?32-f:f; const float*x=XM(3*g-1)+xo;
        kern(C,W[h*3],x,k1);kern(C,W[h*3+1],x+st,k2);kern(C,W[h*3+2],x+2*st,k3);
        float*yr=YM(2*g)+yo,*yi=yr+st; for(int i=0;i<4*R;i++){ST(yr+i*4,SUB(k1[i],k3[i]));ST(yi+i*4,ADD(k1[i],k2[i]));} } } }
}
static void act(int c){                    // style normalisation, then x + sin(ax)^2/a
  int T=J.T; const float*x=J.src+(int64_t)c*T; float*y=J.dst+(int64_t)c*T; float g=1+J.ada[c],b=J.ada[J.C+c],al=J.c->alpha[c];
  V s=S1(0); int i=0; double S=0; for(i=0;i+4<=T;i+=4)s=ADD(s,LD(x+i)); for(int k=0;k<4;k++)S+=((float*)&s)[k]; for(;i<T;i++)S+=x[i]; float mu=S/T;
  V m=S1(mu); s=S1(0); S=0; for(i=0;i+4<=T;i+=4){V d=SUB(LD(x+i),m);s=MA(s,d,d);} for(int k=0;k<4;k++)S+=((float*)&s)[k]; for(;i<T;i++)S+=(x[i]-mu)*(x[i]-mu);
  float sc=g/__builtin_sqrtf((float)(S/T)+1e-5f); V k=S1(sc),o=S1(b-mu*sc),ap=S1(al*0.318309886183790672f),ia=S1(1/al);
  float tail[4];
  for(i=0;i<T;i+=4){ V v; int part=T-i<4; if(part){tail[0]=tail[1]=tail[2]=tail[3]=0;for(int j=i;j<T;j++)tail[j-i]=x[j];v=LD(tail);} else v=LD(x+i);
    v=MA(o,v,k); V u=MUL(v,ap); u=SUB(u,wasm_f32x4_nearest(u)); V z=MUL(u,u);
    V p=MA(S1(-0.59816164f),z,S1(0.07744724f)); p=MA(S1(2.55005102f),z,p); p=MA(S1(-5.16770808f),z,p); p=MA(S1(3.1415926536f),z,p); p=MUL(p,u);
    v=MA(v,MUL(p,p),ia); if(part){ST(tail,v);for(int j=i;j<T;j++)y[j]=tail[j-i];} else ST(y+i,v); }
}
static void addrow(int c){ int T=J.T,i=0; const float*x=J.src+(int64_t)c*T; float*y=J.dst+(int64_t)c*T; for(;i+4<=T;i+=4)ST(y+i,ADD(LD(y+i),LD(x+i))); for(;i<T;i++)y[i]+=x[i]; }
static void work(int op,int i,int t){ switch(op){case 1:forward(i,t);break;case 2:bins(i,t);break;case 3:backward(i,t);break;case 4:act(i);break;case 5:addrow(i);break;} }

static void conv(const Conv*q,int T,const float*x,float*y,float*mem){
  int L=N-q->K+1; J.c=q;J.C=q->C;J.T=T;J.L=L;J.VR=vr;J.pad=(q->K-1)*q->d/2;J.nb=((T+q->d-1)/q->d+L-1)/L;
  int B=J.nb*q->d,w=vr*4,slab=SLAB/w*w; J.X=mem;
  for(J.j0=0;J.j0<B;J.j0+=slab){ int b=B-J.j0<slab?B-J.j0:slab; J.P=(b+w-1)/w; J.Y=J.X+(int64_t)95*J.C*J.P*w;
    J.src=x;par(1,J.C); par(2,17); J.dst=y;par(3,J.C); }
}
// mem needs 159*C*SLAB floats, plus 2*C*T for the working copies. x is overwritten with the result.
EX(block) void block(const Conv*q,int T,float*x,const float*ada,float*mem){
  int C=q->C; float*a=mem,*b=a+(int64_t)C*T,*fm=b+(int64_t)C*T; fm=(float*)(((intptr_t)fm+63)&~63);
  for(int j=0;j<6;j+=2){
    J.C=C;J.T=T;J.c=q+j;J.ada=ada+j*2*C;J.src=x;J.dst=a;par(4,C); conv(q+j,T,a,b,fm);
    J.C=C;J.T=T;J.c=q+j+1;J.ada=ada+(j+1)*2*C;J.src=b;J.dst=b;par(4,C); conv(q+j+1,T,b,a,fm);
    J.C=C;J.T=T;J.src=a;J.dst=x;par(5,C); }
}
EX(plus) void plus(int C,int T,const float*s,float*d){J.C=C;J.T=T;J.src=s;J.dst=d;par(5,C);}
// rearranges a filter from the model file into the order the kernels read it
EX(pack) void pack(const u8*in,int C,int K,int z,u8*out){ int K4=(K+3)/4*4; for(int o=0;o<C;o+=4)for(int c=0;c<C;c++)for(int k=0;k<K4;k++)for(int i=0;i<4;i++)*out++=k<K?in[((int64_t)(o+i)*C+c)*K+k]:z; }
EX(kerntest) void kerntest(int v,int C,const float*W,const float*X,int reps){ V o[20]; J.VR=v; for(int i=0;i<reps;i++){kern(C,W,X,o);} ST((void*)scratch[0],o[0]); }
