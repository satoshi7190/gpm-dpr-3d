uniform highp sampler2D scanField;
uniform bool scanActive;
uniform float scanFront, scanFeather;
uniform vec2 scanLatitude, scanMercator;

// 入力は経度・緯度の格子UV。距離場はメルカトル座標で北から南へ並んでいる。
vec2 orbitReveal(vec2 gridUV) {
  if (!scanActive) return vec2(1.0, 0.0);
  float latitude = radians(mix(scanLatitude.x, scanLatitude.y, gridUV.y));
  float y = (1.0-log(tan(0.78539816339+latitude*0.5))/3.14159265359)*0.5;
  vec2 uv = vec2(gridUV.x, (y-scanMercator.x)/(scanMercator.y-scanMercator.x));
  vec2 size = vec2(textureSize(scanField, 0));
  vec2 p = clamp(uv, 0.0, 1.0)*(size-1.0), a = floor(p), b = min(a+1.0, size-1.0), f = fract(p);
  float along = mix(
    mix(texture(scanField,(a+0.5)/size).g,texture(scanField,(vec2(b.x,a.y)+0.5)/size).g,f.x),
    mix(texture(scanField,(vec2(a.x,b.y)+0.5)/size).g,texture(scanField,(b+0.5)/size).g,f.x),f.y);
  float distance = scanFront-along;
  // 断面の途中でフェードせず、先端より後ろの面をまとめて表示する。
  float mask = 1.0-step(scanFront, along);
  float line = 1.0-smoothstep(0.0, 3.0, abs(distance-scanFeather*0.65));
  float halo = 1.0-smoothstep(0.0, scanFeather*0.55, abs(distance-scanFeather*0.65));
  return vec2(mask, max(line, halo*0.25));
}
