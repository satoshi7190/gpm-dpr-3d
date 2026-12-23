// 雲の面の色と透明度。白を基本に、視線と平行に近い面ほど明るく濃くする。
// 本物の雲は、斜めから見るほど視線が雲の中を長く通るので白く見え、真上から見ると透ける。この見え方に近づける
vec3 cloudUp = mercatorProjection ? vec3(0.0, 0.0, 1.0) : normalize(globePoint);
// 面の向きは、隣の画素との位置の差から求め、上向きにそろえる
vec3 cloudNormal = normalize(cross(dFdx(globePoint), dFdy(globePoint)));
if (dot(cloudNormal, cloudUp) < 0.0) cloudNormal = -cloudNormal;
vec3 cloudView = normalize(globeCamera - globePoint);
// 急な斜面ほど真っ白に寄せる
float cloudSlope = clamp(1.0 - dot(cloudNormal, cloudUp), 0.0, 1.0);
vec3 cloudColor = mix(vec3(0.80, 0.84, 0.90), vec3(1.0), pow(cloudSlope, 0.5));
// 明るさの係数。視線と平行に近い面ほど大きくなる。正面を向いた面で0.2、視線と平行な面で1.2
float cloudIntensity = 1.2 + dot(-cloudView, cloudNormal);
// 雲頂の高さが低いところと、南北60度の端は透明にしてなめらかに消す
float cloudLow = smoothstep(300.0, 2000.0, cloudHeight) * cloudFade;
diffuseColor.rgb = min(cloudColor * clamp(cloudIntensity, 0.75, 1.25), vec3(1.0));
diffuseColor.a = clamp(cloudIntensity * 0.45, 0.0, 1.0) * cloudLow;
// 雲の縁の線：雲頂の高さが800 mになる位置。画面上で約1.2画素の太さにする
float cloudEdge = 1.0 - smoothstep(0.6, 1.2, abs(cloudHeight - 800.0) / max(fwidth(cloudHeight), 1.0));
diffuseColor.a = max(diffuseColor.a, cloudEdge * 0.8 * cloudFade);
diffuseColor.a *= opacity;
if (diffuseColor.a <= 0.003) discard;
