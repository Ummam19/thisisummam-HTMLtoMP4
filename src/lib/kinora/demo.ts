export const DEMO_NAME = "contoh.html";

export const DEMO_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Contoh Kinora</title>
<style>
  html, body {
    margin: 0;
    width: 540px;
    height: 960px;
    overflow: hidden;
    background: #070b14;
    font-family: "Liberation Sans", Inter, ui-sans-serif, sans-serif;
    color: #ffffff;
  }
  .stage {
    position: relative;
    width: 540px;
    height: 960px;
    overflow: hidden;
    background:
      radial-gradient(420px 280px at 50% 16%, rgba(47, 107, 255, 0.55), transparent 68%),
      radial-gradient(360px 280px at 90% 100%, rgba(18, 58, 160, 0.55), transparent 70%),
      #070b14;
  }
  .kicker {
    position: absolute;
    left: 48px;
    top: 78px;
    margin: 0;
    letter-spacing: 0.28em;
    font-size: 15px;
    font-weight: 700;
    color: #b7c8ea;
    animation: fadein 4s ease both;
  }
  h1 {
    position: absolute;
    left: 48px;
    right: 48px;
    top: 340px;
    margin: 0;
    font-size: 78px;
    line-height: 0.9;
    letter-spacing: -0.045em;
    font-weight: 800;
    animation: rise 4s cubic-bezier(.16, .8, .2, 1) both;
  }
  p {
    position: absolute;
    left: 48px;
    right: 48px;
    top: 600px;
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    color: #d5def0;
    animation: fadein 4s ease both;
  }
  .line {
    position: absolute;
    left: 48px;
    bottom: 128px;
    width: 444px;
    height: 5px;
    border-radius: 999px;
    background: linear-gradient(90deg, #2f6bff, #d6e4ff);
    transform-origin: left center;
    animation: draw 4s cubic-bezier(.2, .7, .2, 1) both;
  }
  .orb {
    position: absolute;
    left: 48px;
    bottom: 168px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: #2f6bff;
    box-shadow: 0 0 18px #2f6bff;
    animation: travel 4s cubic-bezier(.2, .7, .2, 1) both;
  }
  @keyframes rise {
    from { opacity: 0; transform: translateY(46px); }
    to { opacity: 1; transform: none; }
  }
  @keyframes fadein {
    from { opacity: 0; }
    25% { opacity: 1; }
    to { opacity: 1; }
  }
  @keyframes draw {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
  }
  @keyframes travel {
    from { transform: translateX(0); }
    to { transform: translateX(420px); }
  }
</style>
</head>
<body>
  <main class="stage">
    <p class="kicker">CONTOH</p>
    <h1>Dari HTML<br>jadi film.</h1>
    <p>9:16 · empat detik.</p>
    <div class="line"></div>
    <div class="orb"></div>
  </main>
</body>
</html>
`;
