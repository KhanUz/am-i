#version 300 es
// Shared fullscreen triangle for every filter pass — no buffers needed.
// Same trick as ShaderBackground's VERT, plus a v_uv output so fragment
// filters can sample the scene texture in 0..1 screen space.
out vec2 v_uv;
void main() {
  vec2 v = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = v;
  gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0);
}
