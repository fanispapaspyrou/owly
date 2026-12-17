import { useEffect, useRef } from 'react';

/**
 * Daylight: the ground behind every Owly screen. An Aegean morning sky,
 * painted rather than rendered: pale blue at the top, slow white cloud banks,
 * a warm sun low on the right and a peach horizon, so white paper and white
 * app windows sit on it like sheets laid out in the sun.
 *
 * A full-screen WebGL fragment shader. Domain-warped value noise shapes the
 * clouds (soft tops, faint blue undersides), a paper-fibre texture and
 * per-frame grain keep it from reading as a CSS gradient.
 *
 * Quiet by design: it pauses when the tab is hidden or the canvas is off
 * screen, renders a single still frame under prefers-reduced-motion, caps the
 * pixel ratio at 1.5, and the CSS fallback (.sky-fallback) shows the same
 * palette when WebGL is unavailable. High-contrast mode hides it entirely.
 */
const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';

const FRAG = `precision highp float;
uniform vec2 res;
uniform float time;
uniform float frame;
uniform float dpr;

float rand(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = rand(i);
  float b = rand(i + vec2(1.0, 0.0));
  float c = rand(i + vec2(0.0, 1.0));
  float d = rand(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p, int octaves) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 turn = mat2(0.82, -0.57, 0.57, 0.82);
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    sum += amp * noise(p);
    p = turn * p * 2.04 + vec2(3.1, 7.7);
    amp *= 0.5;
  }
  return sum;
}

// Sky ramp, top to floor: Aegean blue, washed blue, marble, peach, mist.
vec3 sky(float x) {
  x = clamp(x, 0.0, 1.0) * 4.0;
  vec3 c = vec3(0.600, 0.792, 0.937);                                  // Aegean sky
  c = mix(c, vec3(0.808, 0.898, 0.973), smoothstep(0.0, 1.0, x));      // washed blue
  c = mix(c, vec3(0.957, 0.957, 0.945), smoothstep(1.0, 2.0, x));      // marble
  c = mix(c, vec3(0.976, 0.871, 0.800), smoothstep(2.0, 3.0, x));      // peach
  c = mix(c, vec3(0.925, 0.937, 0.965), smoothstep(3.0, 4.0, x));      // mist
  return c;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float scale = min(res.x, res.y);
  // uv: x centred, y = 0 at the top, 1 at the bottom (aspect-corrected).
  vec2 uv = vec2((frag.x - 0.5 * res.x) / scale, (res.y - frag.y) / res.y);
  vec2 q = vec2(uv.x * 0.9, uv.y * 1.6);
  float t = time * 0.035;

  vec2 warpA = vec2(fbm(q + vec2(t, 0.0), 3), fbm(q + vec2(5.2, 1.3 - t * 0.5), 3));
  vec2 warpB = vec2(fbm(q + 1.6 * warpA + vec2(1.7, 9.2) + t * 0.5, 3),
                    fbm(q + 1.6 * warpA + vec2(8.3, 2.8) - t * 0.3, 3));
  float field = fbm(q + 1.4 * warpB, 5);

  // Stretch the noise so cloud banks read as shapes, not haze.
  float f = clamp((field - 0.3) / 0.42, 0.0, 1.0);
  float x = uv.y * 0.92 + (f - 0.5) * 0.32 + (warpB.y - 0.5) * 0.18;
  vec3 col = sky(x);

  // Cloud banks: soft white crests with blue-grey undersides; low clouds
  // catch the morning and turn peach, as in a watercolour.
  float band = 0.55 + 0.45 * smoothstep(0.0, 0.35, uv.y);
  float cloud = smoothstep(0.42, 0.86, f) * band;
  float under = smoothstep(0.22, 0.46, f) * (1.0 - smoothstep(0.46, 0.8, f));
  vec3 cloudTint = mix(vec3(1.0, 0.998, 0.995), vec3(1.0, 0.905, 0.86), smoothstep(0.45, 0.95, uv.y));
  col = mix(col, col * vec3(0.9, 0.935, 0.99), under * 0.4);
  col = mix(col, cloudTint, cloud * 0.92);

  // The sun: a warm white glow low on the right, breathing with the clouds.
  float aspect = res.x / res.y;
  vec2 sunAt = vec2(0.34 * aspect, 0.3);
  vec2 d = uv - sunAt + (warpA - 0.5) * 0.1;
  float r = length(d * vec2(1.0, 1.2));
  col = mix(col, vec3(1.0, 0.953, 0.870), exp(-r * r * 3.0) * 0.45);
  col = mix(col, vec3(1.0, 0.992, 0.965), exp(-r * r * 22.0) * 0.5);

  // Paper fibre: stretched noise at two angles, a whisper of texture.
  vec2 f1 = vec2(frag.x * 0.92 + frag.y * 0.39, frag.y * 0.92 - frag.x * 0.39);
  vec2 f2 = vec2(frag.x * 0.5 - frag.y * 0.87, frag.y * 0.5 + frag.x * 0.87);
  float fibre = noise(f1 * vec2(0.035, 0.9) / dpr) * 0.6 + noise(f2 * vec2(0.03, 0.8) / dpr) * 0.4;
  col *= 1.0 - (fibre - 0.5) * 0.012;

  // Film grain, re-seeded every frame.
  float seed = mod(frame, 509.0);
  float grain = rand(frag + seed * vec2(13.7, 5.3)) - 0.5;
  col += grain * 0.012;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export function DaylightSky({ speed = 1, className }: { speed?: number; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) {
      canvas.dataset.sky = 'unsupported';
      return;
    }

    const shader = (type: number, source: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = shader(gl.VERTEX_SHADER, VERT);
    const fs = shader(gl.FRAGMENT_SHADER, FRAG);
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    const cleanup = () => {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
    if (!vs || !fs || !program || !buffer) {
      canvas.dataset.sky = 'unsupported';
      return cleanup;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      canvas.dataset.sky = 'unsupported';
      return cleanup;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // One oversized triangle covers the viewport.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const u = {
      res: gl.getUniformLocation(program, 'res'),
      time: gl.getUniformLocation(program, 'time'),
      frame: gl.getUniformLocation(program, 'frame'),
      dpr: gl.getUniformLocation(program, 'dpr'),
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let clock = 140.0; // a start frame with open sky above the headline
    let last = performance.now();
    let raf = 0;
    let onScreen = true;

    const draw = (now: number) => {
      raf = 0;
      if (!onScreen || document.hidden) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const moving = !reduced.matches && speedRef.current !== 0;
      if (moving) clock += (Math.min(100, now - last) / 1000) * speedRef.current;
      last = now;
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u.res, w, h);
      gl.uniform1f(u.time, clock % 10000);
      gl.uniform1f(u.frame, moving ? Math.floor(now / 80) : 1);
      gl.uniform1f(u.dpr, dpr);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.sky = moving ? 'animated' : 'still';
      if (moving) raf = requestAnimationFrame(draw);
    };
    const wake = () => {
      last = performance.now();
      if (!raf && onScreen && !document.hidden) raf = requestAnimationFrame(draw);
    };

    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      wake();
    });
    const ro = new ResizeObserver(wake);
    io.observe(canvas);
    ro.observe(canvas);
    document.addEventListener('visibilitychange', wake);
    reduced.addEventListener('change', wake);
    wake();

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', wake);
      reduced.removeEventListener('change', wake);
      cleanup();
    };
  }, []);

  return (
    <div className={['sky', className].filter(Boolean).join(' ')} aria-hidden="true">
      <div className="sky-fallback" />
      <canvas ref={canvasRef} className="sky-canvas" />
    </div>
  );
}
