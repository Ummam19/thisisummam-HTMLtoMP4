/** Finite 4s 16:9 scene: CSS keyframes plus a canvas driven by requestAnimationFrame. */
export const SAMPLE_NAME = "kinetic-sample.html";

export const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Kinetic sample</title>
<style>
  html, body {
    margin: 0;
    width: 1280px;
    height: 720px;
    overflow: hidden;
    background: #070b16;
    color: #f4f7fb;
    font-family: Inter, ui-sans-serif, system-ui, sans-serif;
  }
  .stage { position: relative; width: 1280px; height: 720px; overflow: hidden; }
  canvas { position: absolute; inset: 0; width: 1280px; height: 720px; }
  .orb {
    position: absolute;
    width: 340px;
    height: 340px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(80, 140, 255, 0.95), rgba(20, 60, 180, 0.05) 68%);
    filter: blur(2px);
    animation: drift 4s ease-in-out both;
  }
  .ring {
    position: absolute;
    left: 78px;
    top: 150px;
    width: 86px;
    height: 86px;
    border-radius: 50%;
    border: 2px solid rgba(140, 186, 255, 0.85);
    animation: pop 4s cubic-bezier(.2,.7,.2,1) both;
  }
  .card {
    position: absolute;
    left: 88px;
    top: 250px;
    animation: rise 4s cubic-bezier(.16,.84,.2,1) both;
  }
  .kicker {
    margin: 0 0 10px;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 0.28em;
    color: #9dc0ff;
  }
  h1 {
    margin: 0;
    font-size: 92px;
    line-height: 0.92;
    font-weight: 800;
    letter-spacing: -0.045em;
  }
  .sub { margin: 16px 0 0; font-size: 28px; font-weight: 500; color: #d5deea; }
  .bar {
    position: absolute;
    left: 88px;
    bottom: 86px;
    width: 420px;
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    width: 100%;
    transform-origin: left center;
    background: #6aa2ff;
    animation: fill 4s linear both;
  }
  @keyframes drift {
    0% { transform: translate(860px, 40px) scale(0.82); opacity: 0.4; }
    45% { transform: translate(760px, 250px) scale(1.12); opacity: 1; }
    100% { transform: translate(900px, 120px) scale(0.9); opacity: 0.55; }
  }
  @keyframes rise {
    0% { opacity: 0; transform: translateY(48px); }
    18% { opacity: 1; transform: none; }
    78% { opacity: 1; transform: none; }
    100% { opacity: 0; transform: translateY(-28px); }
  }
  @keyframes pop {
    0% { opacity: 0; transform: scale(0.4); }
    20% { opacity: 1; transform: scale(1); }
    100% { opacity: 0; transform: scale(1.35); }
  }
  @keyframes fill {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
  }
</style>
</head>
<body>
  <div class="stage">
    <div class="orb"></div>
    <canvas id="sparks" width="1280" height="720"></canvas>
    <div class="ring"></div>
    <div class="card">
      <p class="kicker">KINETIC</p>
      <h1>Hello<br>motion</h1>
      <p class="sub">CSS keyframes and canvas, one cycle.</p>
    </div>
    <div class="bar"><span></span></div>
  </div>
  <script>
    (function () {
      var canvas = document.getElementById("sparks");
      var ctx = canvas.getContext("2d");
      var dots = [];
      for (var i = 0; i < 70; i++) {
        dots.push({
          x: Math.random() * 1280,
          y: Math.random() * 720,
          r: 1 + Math.random() * 2.4,
          s: 28 + Math.random() * 70,
          a: 0.35 + Math.random() * 0.6
        });
      }
      function draw(now) {
        var t = now / 1000;
        ctx.clearRect(0, 0, 1280, 720);
        for (var i = 0; i < dots.length; i++) {
          var d = dots[i];
          var y = (d.y - t * d.s) % 720;
          if (y < 0) y += 720;
          ctx.beginPath();
          ctx.fillStyle = "rgba(170, 205, 255," + d.a + ")";
          ctx.arc(d.x, y, d.r, 0, Math.PI * 2);
          ctx.fill();
        }
        requestAnimationFrame(draw);
      }
      requestAnimationFrame(draw);
    })();
  <\/script>
</body>
</html>
`;
