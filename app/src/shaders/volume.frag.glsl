precision highp float;
precision highp sampler3D;
// ORBIT_REVEAL
uniform sampler3D volume;
uniform sampler2D trackField;
uniform bool trackEnabled;
uniform bool heightClipping;
uniform bool mercatorProjection;
uniform vec2 trackLimits;
uniform mat4 clipToLocal, localToClip;
uniform vec2 viewport, depthRange;
uniform vec3 dimensions, densityDimensions, clipMin, clipMax;
uniform vec4 region; // south, north, minHeight, maxHeight
uniform vec4 projectionBounds; // Mercator north, south, bottom, top
uniform vec2 heightRange;
uniform vec3 sphereAnchor;
uniform vec2 longitudeRange;
uniform float cellSize;
uniform float threshold, maxRain, opacity, exaggeration, stepScale;
uniform bool reflectivity;
uniform float valueScale;
// 表示の種類。0 = 降水強度、1 = 雨と雪、2 = 降水タイプ。
// 切り替えの間は、displayFrom を上から下へ消してから、displayTo を下から上へ出す
uniform int displayFrom, displayTo;
// 切り替えの進み。0で全区画が displayFrom、0.5で全区画が消え、1で全区画が displayTo
uniform float mosaicProgress;
// 区分の表示で、3つの区分のそれぞれを描くなら1
uniform vec3 phaseVisible;
uniform int maxSteps;
uniform vec3 palette[6];
uniform vec3 phaseColors[3];
// 降水タイプの色。層状性・その他・対流性の順
uniform vec3 typeColors[3];
// 切り替えのグリッチに使う時刻(秒)
uniform float time;
out vec4 outColor;

float acrossAt(vec2 uv) {
  ivec2 size = textureSize(trackField,0);
  vec2 p = clamp(uv,vec2(0.0),vec2(1.0))*vec2(size-1);
  ivec2 a = ivec2(floor(p)), b = min(a+1,size-1);
  vec2 f = fract(p);
  return mix(mix(texelFetch(trackField,a,0).r,texelFetch(trackField,ivec2(b.x,a.y),0).r,f.x),
    mix(texelFetch(trackField,ivec2(a.x,b.y),0).r,texelFetch(trackField,b,0).r,f.x),f.y);
}

// rgba = 降水量・有効フラグ・雪の割合・対流性の割合。有効フラグ以外は、有効フラグで割って戻す
vec4 readVolume(vec3 uv) {
  vec3 paddedSize = dimensions + 2.0;
  vec3 texCoord = (uv * dimensions + 1.0) / paddedSize;
  return texture(volume, texCoord);
}
// 区画の大きさ(度)。切り替えのモザイクは、この大きさの緯度経度の区画ごとに入れ替える
const float MOSAIC_SIZE = 0.1;
// 入れ替わる前後のこの幅の間、区画をグリッチさせる。切り替えの進みに対する割合
const float GLITCH_BAND = 0.18;
float mosaicHash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
// 高さ方向の区画の大きさ(m)。消えるときも出るときも、この厚さの層ごとに進む
const float MOSAIC_HEIGHT = 500.0;
// この高さを一番上とみなして、消える・出る順番を決める(m)
const float MOSAIC_TOP = 15000.0;
// 区画ごとの乱数を混ぜる割合。大きいほど、消える・出る境目がぎざぎざになる
const float MOSAIC_JITTER = 0.3;
/**
 * この位置で使う表示の種類。-1 なら描かない。
 * 切り替えの前半は今の表示を上から下へ消し、後半は次の表示を下から上へ出す。
 * height は0が地表、1が一番上。random は区画ごとの乱数で、seed は区画を表す値。
 * glitch には、境目の近さを0〜1で返す。境目の区画は、出たり消えたりを速く繰り返す
 */
int mosaicDisplay(float height, float random, vec2 seed, out float glitch) {
  glitch = 0.0;
  if (mosaicProgress >= 1.0) return displayTo;
  if (mosaicProgress <= 0.0) return displayFrom;
  bool leaving = mosaicProgress < 0.5;
  float front = leaving ? mosaicProgress * 2.0 : mosaicProgress * 2.0 - 1.0;
  // 境目の前後にグリッチの幅を取っても、始めと終わりでどの区画もグリッチしないよう広げる
  front = front * (1.0 + 2.0 * GLITCH_BAND) - GLITCH_BAND;
  float key = mix(leaving ? 1.0 - height : height, random, MOSAIC_JITTER);
  glitch = 1.0 - smoothstep(0.0, GLITCH_BAND, abs(front - key));
  bool passed = key < front;
  // 1秒に24回、区画ごとに出す・消すを選び直してちらつかせる
  if (glitch > 0.0) passed = mosaicHash(seed + floor(time * 24.0) * 7.31) < 0.5;
  if (leaving) return passed ? -1 : displayFrom;
  return passed ? displayTo : -1;
}
int displayAt(float longitude, float latitude, float altitude, out float glitch) {
  float layer = floor(max(altitude, 0.0) / MOSAIC_HEIGHT);
  vec2 block = floor(vec2(longitude, latitude) / MOSAIC_SIZE) + vec2(0.0, layer * 1013.0);
  float height = clamp((layer + 0.5) * MOSAIC_HEIGHT / MOSAIC_TOP, 0.0, 1.0);
  return mosaicDisplay(height, mosaicHash(block), block, glitch);
}
vec3 colorForRain(float value) {
  if (reflectivity) {
    if (value < 10.0) return mix(palette[0], palette[1], clamp((value+10.0)/20.0,0.0,1.0));
    float p = clamp((value-10.0)/10.0,0.0,4.0);
    int i = min(3,int(floor(p)));
    return mix(palette[i+1],palette[i+2],p-float(i));
  }
  if (value < 2.0) return mix(palette[0], palette[1], clamp(value / 2.0, 0.0, 1.0));
  if (value < 5.0) return mix(palette[1], palette[2], (value - 2.0) / 3.0);
  if (value < 10.0) return mix(palette[2], palette[3], (value - 5.0) / 5.0);
  if (value < 20.0) return mix(palette[3], palette[4], (value - 10.0) / 10.0);
  return mix(palette[4], palette[5], clamp((value - 20.0) / 30.0, 0.0, 1.0));
}
// 区分の割合から、3つの区分のどれを描くかを引く。区切りは色の補間の中間
float phaseShown(float solid) {
  return solid < 0.25 ? phaseVisible.x : solid < 0.75 ? phaseVisible.y : phaseVisible.z;
}
// 区分の割合が0なら1つ目、0.5なら2つ目、1なら3つ目の区分の色。境目は補間でなめらかにつなぐ。
// 雨と雪なら雨・混相・雪、降水タイプなら層状性・その他・対流性
vec3 colorForCategory(float share, int display) {
  vec3 low = display == 1 ? phaseColors[0] : typeColors[0];
  vec3 middle = display == 1 ? phaseColors[1] : typeColors[1];
  vec3 high = display == 1 ? phaseColors[2] : typeColors[2];
  return share < 0.5 ? mix(low,middle,share*2.0) : mix(middle,high,share*2.0-1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(12.92*c, 1.055*pow(max(c, vec3(0.0)),vec3(1.0/2.4))-0.055, step(vec3(0.0031308),c));
}
// 表示座標を元の緯度・経度・実高度の格子へ戻す。
vec3 gridAt(vec3 local) {
  vec3 p = local+sphereAnchor;
  if (mercatorProjection) {
    float latitude = atan(sinh(3.14159265359*(1.0-2.0*p.y)));
    float longitude = p.x*360.0-180.0;
    float altitude = p.z*40030228.88407185*cos(latitude)/exaggeration;
    return vec3((longitude-longitudeRange.x)/(longitudeRange.y-longitudeRange.x),
      (degrees(latitude)-region.x)/(region.y-region.x),(altitude-region.z)/(region.w-region.z));
  }
  float radius = length(p);
  float latitude = degrees(asin(clamp(p.y/radius,-1.0,1.0)));
  float longitude = degrees(atan(p.x,p.z));
  float middle = (longitudeRange.x+longitudeRange.y)*0.5;
  longitude = middle + mod(longitude-middle+180.0,360.0)-180.0;
  float altitude = (radius-1.0)*6371008.8/exaggeration;
  return vec3((longitude-longitudeRange.x)/(longitudeRange.y-longitudeRange.x),
    (latitude-region.x)/(region.y-region.x),(altitude-region.z)/(region.w-region.z));
}
vec2 trackUV(vec3 local) {
  vec3 uv = gridAt(local);
  float latitude = radians(mix(region.x,region.y,uv.y));
  float mercY = (1.0-log(tan(0.78539816339+latitude*0.5))/3.14159265359)*0.5;
  return vec2(uv.x,(mercY-projectionBounds.x)/(projectionBounds.y-projectionBounds.x));
}
void main() {
  vec2 ndc = gl_FragCoord.xy / viewport * 2.0 - 1.0;
  vec4 nearPoint = clipToLocal * vec4(ndc, -1.0, 1.0);
  vec4 farPoint = clipToLocal * vec4(ndc, 1.0, 1.0);
  vec3 origin = nearPoint.xyz / nearPoint.w;
  vec3 direction = normalize(farPoint.xyz / farPoint.w - origin);
  vec3 safeDirection = mix(vec3(1.0e-8), direction, greaterThan(abs(direction), vec3(1.0e-8)));
  vec3 a = (clipMin - origin) / safeDirection, b = (clipMax - origin) / safeDirection;
  vec3 nearT = min(a,b), farT = max(a,b);
  float start = max(0.0, max(nearT.x, max(nearT.y, nearT.z)));
  float end = min(farT.x, min(farT.y, farT.z));
  // 地表に達したレイは止め、地球の裏側を積分しない。
  vec3 sphereOrigin = origin+sphereAnchor;
  float earthB = dot(sphereOrigin,direction), earthC = dot(sphereOrigin,sphereOrigin)-1.0;
  float earthD = earthB*earthB-earthC;
  if (!mercatorProjection && earthD > 0.0) {
    float earthHit = -earthB-sqrt(earthD);
    if (earthHit >= 0.0) end = min(end,earthHit);
    else if (earthC < 0.0) discard;
  }
  if (start >= end) discard;
  float stepLength = stepScale*cellSize;
  // 極端な角度でも全区間を積分し、ステップ数の上限で奥が途切れないようにする。
  stepLength = max(stepLength, (end-start)/float(maxSteps));
  vec4 result = vec4(0.0);
  float firstDepth = 1.0;
  float nextDistance = 0.0;
  if (trackEnabled) nextDistance = acrossAt(trackUV(origin+direction*start));
  for (int i=0; i<768; i++) {
    float t = start + float(i)*stepLength;
    if (i >= maxSteps || t >= end || result.a > 0.995) break;
    float nextT = min(end, start+float(i+1)*stepLength);
    float dt = nextT-t;
    if (trackEnabled) {
      // 狭い観測幅も飛び越さないよう、各ステップと距離範囲の交差を積分する。
      // 前のステップの終端を使い回す。continue で区間を飛ばすときも、その前に更新しておく。
      float distance0 = nextDistance;
      nextDistance = acrossAt(trackUV(origin+direction*nextT));
      float delta = nextDistance-distance0;
      if (abs(delta) < 0.00001) {
        if (distance0 < trackLimits.x || distance0 > trackLimits.y) continue;
      } else {
        vec2 limits = (trackLimits-distance0)/delta;
        float lo = max(0.0,min(limits.x,limits.y));
        float hi = min(1.0,max(limits.x,limits.y));
        if (hi <= lo) continue;
        t += lo*dt;
        dt *= hi-lo;
      }
    }
    if (heightClipping) {
      // ステップの中点だけで判定すると薄い高度層を飛ばしてしまうので、層と交差した長さを積分する。
      float h0 = mix(region.z,region.w,gridAt(origin+direction*t).z);
      float h1 = mix(region.z,region.w,gridAt(origin+direction*(t+dt)).z);
      float delta = h1-h0;
      if (abs(delta) < 0.001) {
        if (h0 < heightRange.x || h0 > heightRange.y) continue;
      } else {
        vec2 limits = (heightRange-h0)/delta;
        float lo = max(0.0,min(limits.x,limits.y));
        float hi = min(1.0,max(limits.x,limits.y));
        if (hi <= lo) continue;
        t += lo*dt;
        dt *= hi-lo;
      }
    }
    vec3 p = origin + direction*(t+0.5*dt);
    vec3 uv = gridAt(p);
    float altitude = mix(region.z,region.w,uv.z);
    if (altitude < heightRange.x || altitude > heightRange.y) continue;
    if (any(lessThan(uv,vec3(0.0))) || any(greaterThan(uv,vec3(1.0)))) continue;
    float reveal = orbitReveal(uv.xy).x;
    if (reveal <= 0.0) continue;
    // 未観測のセルへははみ出させない。無降水の0は補間に含める。
    ivec3 cell = clamp(ivec3(floor(uv*dimensions)),ivec3(0),ivec3(dimensions)-1) + 1;
    if (texelFetch(volume,cell,0).g < 0.5) continue;
    vec4 sampleValue = readVolume(uv);
    if (sampleValue.g < 0.00001) continue;
    // テクスチャは半精度で、値を valueScale で割って入れてある
    float rain = sampleValue.r/sampleValue.g*valueScale;
    if (rain <= 0.0) continue;
    if (reflectivity) rain = 10.0 * log(rain) / log(10.0);
    if (rain < threshold || rain > maxRain) continue;
    float longitude = mix(longitudeRange.x,longitudeRange.y,uv.x), latitude = mix(region.x,region.y,uv.y);
    float glitch;
    int display = displayAt(longitude, latitude, altitude, glitch);
    if (display < 0) continue;
    // グリッチ中の区画は、緯度方向の細い帯でところどころ抜いて、映像が乱れたように見せる
    if (glitch > 0.0 && mosaicHash(vec2(floor(latitude * 60.0), floor(time * 30.0))) < glitch * 0.35) continue;
    // 区分の表示では、雨と雪は雪の割合、降水タイプは対流性の割合で塗り分ける
    float share = clamp((display == 1 ? sampleValue.b : sampleValue.a)/sampleValue.g,0.0,1.0);
    if (display != 0 && phaseShown(share) < 0.5) continue;
    float fade = smoothstep(threshold, threshold + max(0.5,threshold*0.1), rain);
    float opticalLength = length((gridAt(p+direction*dt*0.5)-gridAt(p-direction*dt*0.5))*densityDimensions);
    float alpha = (opacity >= 1.0 ? 1.0 : 1.0-pow(1.0-opacity, opticalLength*fade))*reveal;
    vec3 color = display == 0 ? colorForRain(rain) : colorForCategory(share, display);
    if (glitch > 0.0) {
      // シアンかマゼンタを薄く乗せて、少しだけ明るくする。色は区画と時刻でゆっくり選び直す
      vec2 block = floor(vec2(longitude, latitude) / MOSAIC_SIZE);
      vec3 tint = mosaicHash(block * 1.7 + floor(time * 6.0)) < 0.5 ? vec3(0.13, 0.83, 0.93) : vec3(0.94, 0.33, 0.85);
      color = mix(color, tint, glitch * 0.25) * (1.0 + glitch * 0.15);
      alpha = clamp(alpha * (1.0 + glitch * 0.3), 0.0, 1.0);
    }
    if (alpha <= 0.0) continue;
    if (result.a == 0.0) {
      vec4 hit = localToClip*vec4(p,1.0);
      firstDepth = clamp(hit.z/hit.w*0.5+0.5,0.0,1.0);
    }
    result.rgb += (1.0-result.a)*alpha*color;
    result.a += (1.0-result.a)*alpha;
  }
  if (result.a <= 0.0001) discard;
  // gl_FragDepth に直接書き込む値には、gl.depthRange が自動では適用されない。
  // そのため、MapLibre が地図のレイヤー用に確保した範囲へ自分で合わせる。
  gl_FragDepth = mix(depthRange.x,depthRange.y,firstDepth);
  outColor = vec4(toSRGB(result.rgb/result.a),result.a);
}
