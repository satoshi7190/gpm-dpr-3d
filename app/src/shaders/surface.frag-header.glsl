uniform sampler2D surfaceRain;
uniform vec2 surfaceDimensions;
uniform float surfaceThreshold;
uniform bool surfaceReflectivity;
// 表示の種類。0 = 降水強度、1 = 雨と雪、2 = 降水タイプ。
// 切り替えの間は、surfaceDisplayFrom を消してから surfaceDisplayTo を出す。地表は3Dの降水の一番下にあたる
uniform int surfaceDisplayFrom, surfaceDisplayTo;
uniform float surfaceMosaicProgress;
// この地域の西端・東端・南端・北端の経緯度。区画を決めるのに使う
uniform vec4 surfaceBounds;
uniform vec3 surfacePhaseColors[3];
// 降水タイプの色。層状性・その他・対流性の順
uniform vec3 surfaceTypeColors[3];
// 区分の表示で、3つの区分のそれぞれを描くなら1
uniform vec3 surfacePhaseVisible;
uniform float surfaceMaxRain;
uniform float surfaceHasFootprint;
uniform vec3 surfacePalette[6];
varying vec2 surfaceUV;
// r = 降水量、g = 雪の割合、b = 対流性の割合
vec3 surfaceCell(vec2 cell) {
  return texture2D(surfaceRain, (clamp(cell, vec2(0.0), surfaceDimensions-1.0)+0.5)/surfaceDimensions).rgb;
}
// x = 降水量、y = 有効値の重み、z = 雪の割合、w = 対流性の割合
vec4 surfaceValue() {
  // 降水値と有効値の重みを別々に補間し、欠測との境も滑らかに合成する。
  vec2 p = surfaceUV*surfaceDimensions-0.5, base = floor(p), f = fract(p);
  float sum = 0.0, weight = 0.0, solid = 0.0, convective = 0.0;
  for (int y=0; y<2; y++) for (int x=0; x<2; x++) {
    vec2 side = vec2(float(x),float(y));
    vec2 w = mix(1.0-f,f,side);
    vec3 v = surfaceCell(base+side);
    if (v.x >= 0.0) {
      sum += v.x*w.x*w.y; solid += v.y*w.x*w.y; convective += v.z*w.x*w.y; weight += w.x*w.y;
    }
  }
  return weight > 0.0 ? vec4(sum/weight, weight, solid/weight, convective/weight) : vec4(-1.0, 0.0, 0.0, 0.0);
}
// 区画の大きさ(度)。3Dの降水と同じ区画で切り替える
const float SURFACE_MOSAIC_SIZE = 0.1;
// 入れ替わる前後のこの幅の間、区画をグリッチさせる。3Dの降水と同じ値
const float SURFACE_GLITCH_BAND = 0.18;
// 区画ごとの乱数を混ぜる割合。3Dの降水の MOSAIC_JITTER と同じ値にする
const float SURFACE_MOSAIC_JITTER = 0.3;
// グリッチのちらつきに使う時刻(秒)
uniform float surfaceTime;
float surfaceHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
vec2 surfaceLonLat() {
  return vec2(mix(surfaceBounds.x, surfaceBounds.y, surfaceUV.x), mix(surfaceBounds.z, surfaceBounds.w, surfaceUV.y));
}
// この位置で使う表示の種類。-1 なら色を付けない。glitch には境目の近さを0〜1で返す。3Dの降水と同じ決め方
int surfaceDisplay(out float glitch) {
  glitch = 0.0;
  if (surfaceMosaicProgress >= 1.0) return surfaceDisplayTo;
  if (surfaceMosaicProgress <= 0.0) return surfaceDisplayFrom;
  vec2 block = floor(surfaceLonLat() / SURFACE_MOSAIC_SIZE);
  float random = surfaceHash(block);
  bool leaving = surfaceMosaicProgress < 0.5;
  float front = leaving ? surfaceMosaicProgress * 2.0 : surfaceMosaicProgress * 2.0 - 1.0;
  front = front * (1.0 + 2.0 * SURFACE_GLITCH_BAND) - SURFACE_GLITCH_BAND;
  // 地表は一番下なので、消えるのは最後、出るのは最初になる。3Dの降水と同じ式で高さを0にした値
  float key = mix(leaving ? 1.0 : 0.0, random, SURFACE_MOSAIC_JITTER);
  glitch = 1.0 - smoothstep(0.0, SURFACE_GLITCH_BAND, abs(front - key));
  bool passed = key < front;
  if (glitch > 0.0) passed = surfaceHash(block + floor(surfaceTime * 24.0) * 7.31) < 0.5;
  if (leaving) return passed ? -1 : surfaceDisplayFrom;
  return passed ? surfaceDisplayTo : -1;
}
vec3 surfaceColor(float v) {
  if (surfaceReflectivity) {
    if (v < 10.0) return mix(surfacePalette[0],surfacePalette[1],clamp((v+10.0)/20.0,0.0,1.0));
    if (v < 20.0) return mix(surfacePalette[1],surfacePalette[2],(v-10.0)/10.0);
    if (v < 30.0) return mix(surfacePalette[2],surfacePalette[3],(v-20.0)/10.0);
    if (v < 40.0) return mix(surfacePalette[3],surfacePalette[4],(v-30.0)/10.0);
    return mix(surfacePalette[4],surfacePalette[5],clamp((v-40.0)/10.0,0.0,1.0));
  }
  if (v < 2.0) return mix(surfacePalette[0],surfacePalette[1],v/2.0);
  if (v < 5.0) return mix(surfacePalette[1],surfacePalette[2],(v-2.0)/3.0);
  if (v < 10.0) return mix(surfacePalette[2],surfacePalette[3],(v-5.0)/5.0);
  if (v < 20.0) return mix(surfacePalette[3],surfacePalette[4],(v-10.0)/10.0);
  return mix(surfacePalette[4],surfacePalette[5],clamp((v-20.0)/30.0,0.0,1.0));
}
// 区分の割合から、3つの区分のどれを描くかを引く。区切りは色の補間の中間
float surfacePhaseShown(float solid) {
  return solid < 0.25 ? surfacePhaseVisible.x : solid < 0.75 ? surfacePhaseVisible.y : surfacePhaseVisible.z;
}
// 区分の割合が0なら1つ目、0.5なら2つ目、1なら3つ目の区分の色
vec3 surfaceCategoryColor(float share, int display) {
  vec3 low = display == 1 ? surfacePhaseColors[0] : surfaceTypeColors[0];
  vec3 middle = display == 1 ? surfacePhaseColors[1] : surfaceTypeColors[1];
  vec3 high = display == 1 ? surfacePhaseColors[2] : surfaceTypeColors[2];
  return share < 0.5 ? mix(low,middle,share*2.0) : mix(middle,high,share*2.0-1.0);
}
