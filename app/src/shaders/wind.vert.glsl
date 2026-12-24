// 1区間を細長い四角形にして、画面の上で一定の太さの線にする。
// 前半の projectTile は、MapLibre から受け取った投影の処理
in vec4 windStart; // メルカトル座標のx・y、道筋の始まりからの時間、濃さ
in vec4 windEnd;
in float windOffset;
uniform vec2 windViewport;
uniform vec3 windTime; // 今の時間、ひと回りの時間、線の長さにあたる時間
out float windAge;
out float windWeight;
out float windSide;

// 芯の外側のにじみまで含めた幅の半分。wind.frag.glsl のにじみの幅とそろえる
const float HALF_WIDTH = 6.0;

void main() {
    float side = float(gl_VertexID % 2) * 2.0 - 1.0;
    float along = float(gl_VertexID / 2);
    float head = mod(windTime.x + windOffset, windTime.y);
    windAge = (head - mix(windStart.z, windEnd.z, along)) / windTime.z;
    windWeight = mix(windStart.w, windEnd.w, along);
    windSide = side * HALF_WIDTH;
    vec4 a = projectTile(windStart.xy);
    vec4 b = projectTile(windEnd.xy);
    // 今光っていない区間と、カメラの後ろへ回る区間は描かない
    bool idle = head < windStart.z || head - windEnd.z > windTime.z;
    if (idle || a.w <= 0.0 || b.w <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    vec2 direction = (b.xy / b.w - a.xy / a.w) * windViewport;
    float size = length(direction);
    vec2 normal = size > 0.0001 ? vec2(-direction.y, direction.x) / size : vec2(0.0);
    vec4 position = along < 0.5 ? a : b;
    position.xy += normal * side * HALF_WIDTH * 2.0 / windViewport * position.w;
    gl_Position = position;
}
