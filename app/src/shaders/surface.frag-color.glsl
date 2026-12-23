vec4 sampleRain = surfaceValue();
float glitch;
int display = surfaceDisplay(glitch);
// グリッチ中の区画は、緯度方向の細い帯でところどころ抜く
if (glitch > 0.0 && surfaceHash(vec2(floor(surfaceLonLat().y * 60.0), floor(surfaceTime * 30.0))) < glitch * 0.35) discard;
// 区分の表示では、雨と雪は雪の割合、降水タイプは対流性の割合で塗り分ける
float share = clamp(display == 1 ? sampleRain.z : sampleRain.w, 0.0, 1.0);
vec2 reveal = orbitReveal(surfaceUV);
if (reveal.x <= 0.0) discard;
float rain = sampleRain.x;
bool hasSignal = rain > 0.0;
if (surfaceReflectivity && hasSignal) rain = 10.0 * log(rain) / log(10.0);
float coverage = surfaceHasFootprint > 0.5 ? 1.0 : sampleRain.y;
if (coverage <= 0.0) discard;
float colored = hasSignal && rain >= surfaceThreshold && rain <= surfaceMaxRain ? sampleRain.y : 0.0;
// 区分の表示で選んでいない区分は、範囲外の降水と同じく灰色にする
if (display != 0 && surfacePhaseShown(share) < 0.5) colored = 0.0;
// 切り替えの途中で消えている区画は、範囲外の降水と同じく灰色にする
if (display < 0) colored = 0.0;
float alpha = mix(0.16, 1.0, colored);
diffuseColor.rgb = mix(vec3(0.16), (display != 0 ? surfaceCategoryColor(share, display) : surfaceColor(surfaceReflectivity ? rain : max(rain, 0.0))), colored) / alpha;
diffuseColor.a *= alpha * coverage;
if (glitch > 0.0) {
  // シアンかマゼンタを薄く乗せて、少しだけ明るくする。3Dの降水と同じ色と強さ
  vec2 block = floor(surfaceLonLat() / SURFACE_MOSAIC_SIZE);
  vec3 tint = surfaceHash(block * 1.7 + floor(surfaceTime * 6.0)) < 0.5 ? vec3(0.13, 0.83, 0.93) : vec3(0.94, 0.33, 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, tint, glitch * 0.25) * (1.0 + glitch * 0.15);
}
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.35, 0.9, 1.0), reveal.y);
diffuseColor.a = max(diffuseColor.a, reveal.y * 0.85 * coverage) * reveal.x;
