void main() {
  vec3 ray = globePoint-globeCamera;
  float a = dot(ray,ray), b = dot(globeCamera,ray), c = dot(globeCamera,globeCamera)-1.0;
  float discriminant = b*b-a*c;
  if (!mercatorProjection && discriminant > 0.0) {
    float hit = (-b-sqrt(discriminant))/a;
    // 頂点間を直線で結ぶと地表の線は弦になって地面へわずかに沈む。
    // 地表から約3 km以内の沈みは隠さない。0.0005は地球半径を1とした長さ。
    if (hit >= 0.0 && (1.0-hit)*sqrt(a) > 0.0005) discard;
  }
