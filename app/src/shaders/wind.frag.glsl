precision highp float;
in float windAge;
in float windWeight;
in float windSide;
out vec4 color;

// 降水の凡例の緑と見分けられるよう、青みを足した緑にする
const vec3 CORE = vec3(0.86, 1.0, 0.94);
const vec3 GLOW = vec3(0.10, 0.96, 0.62);

void main() {
    if (windAge < 0.0 || windAge > 1.0) discard;
    // 先頭が四角く切れて見えないよう、わずかにぼかす
    float tail = (1.0 - windAge) * smoothstep(0.0, 0.08, windAge) * windWeight;
    float offset = abs(windSide);
    float core = (1.0 - smoothstep(0.4, 1.2, offset)) * tail;
    // 線の近くは濃く、外へ向かって薄くにじませる。四角形の端では0になる
    float fade = 1.0 - smoothstep(0.0, 6.0, offset);
    float glow = (0.65 * exp(-offset * offset / 3.0) + 0.35 * fade * fade) * tail;
    float alpha = core + glow * (1.0 - core);
    color = vec4(CORE * core + GLOW * glow * (1.0 - core), alpha);
}
