#include <color_fragment>
// 輪郭に沿った距離と時間だけで線を流す。オフセットが増えると模様は距離の大きい側へ動く。
// 1周期の中で、進む側の頭を濃く、尻尾へ向けて薄くする。隙間も薄く残し、つかめる線だとわかるようにする。
float dashCoordinate = (outlineDistance - outlineOffset) / outlinePeriod + outlineShiftValue;
float t = fract(dashCoordinate);
float feather = clamp(fwidth(dashCoordinate), 0.01, 0.2);
// 周期の後ろ7割を尾にして、頭へ向けて濃くする
float tail = smoothstep(0.3, 1.0, t);
tail *= tail;
// 頭の先端は切り立たせ、ぎざつかないよう境目だけぼかす
float head = 1.0 - smoothstep(1.0 - feather, 1.0, t);
float ink = tail * head;
diffuseColor.a *= mix(0.3, 1.0, ink);
// 降水の向こう側の面の線は、透けて見えないよう薄くする。
float behind = outlineSideValue < 0.5 ? 0.0 : outlineSideValue < 1.5 ? outlineBehind.x : outlineBehind.y;
diffuseColor.a *= mix(1.0, 0.12, behind);
