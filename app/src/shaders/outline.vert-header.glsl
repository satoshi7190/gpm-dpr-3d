attribute float lineDistance;
// 破線の模様を周期の何割ずらすか。重なる線どうしで模様を交互に並べる。
attribute float outlineShift;
varying float outlineDistance;
varying float outlineShiftValue;
// 降水の向こうに隠れうる線の面。0は隠れない線、1は左側の面、2は右側の面。
attribute float outlineSide;
varying float outlineSideValue;
