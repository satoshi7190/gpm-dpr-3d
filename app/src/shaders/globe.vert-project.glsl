vec4 localPosition = vec4(transformed,1.0);
#ifdef USE_INSTANCING
  localPosition = instanceMatrix * localPosition;
#endif
vec3 merc = (modelMatrix * localPosition).xyz;
merc.xy += globeMercatorAnchor;
float lon = merc.x*6.28318530718-3.14159265359;
float lat = atan(sinh(3.14159265359*(1.0-2.0*merc.y)));
float radius = 1.0 + merc.z*6.28318530718*cos(lat);
globePoint = mercatorProjection ? merc : radius*vec3(sin(lon)*cos(lat),sin(lat),cos(lon)*cos(lat));
vec4 mvPosition = vec4(globePoint-globeAnchor,1.0);
gl_Position = projectionMatrix * mvPosition;
