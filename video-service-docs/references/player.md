# references/player.md — Embed Player

## What the player container is

A dead-simple Nginx container serving a single static HTML file. No framework, no build step. The HTML file loads HLS.js from CDN and plays the video.

---

## Dockerfile

```dockerfile
FROM nginx:1.25-alpine
COPY public/ /usr/share/nginx/html/
COPY nginx-player.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
```

nginx-player.conf:
```nginx
server {
    listen 8080;
    root /usr/share/nginx/html;

    location / {
        try_files $uri /embed.html;
    }

    # All /embed/* routes serve embed.html
    location /embed/ {
        try_files $uri /embed.html;
    }
}
```

---

## embed.html

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Video Player</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background: #000;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      font-family: sans-serif;
    }
    #container {
      width: 100%;
      height: 100%;
      position: relative;
    }
    video {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: none;
    }
    #status {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      color: #fff;
      gap: 12px;
    }
    .spinner {
      width: 40px;
      height: 40px;
      border: 3px solid rgba(255,255,255,0.2);
      border-top-color: #fff;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-icon { font-size: 40px; }
    .message { font-size: 14px; color: rgba(255,255,255,0.7); }
  </style>
</head>
<body>
  <div id="container">
    <video id="video" controls playsinline></video>
    <div id="status">
      <div class="spinner" id="spinner"></div>
      <div class="message" id="message">Loading...</div>
    </div>
  </div>

  <script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js"></script>
  <script>
    const videoId = location.pathname.split('/').filter(Boolean).pop()
    const apiBase = location.origin  // same origin — goes through nginx to the API

    const video = document.getElementById('video')
    const spinner = document.getElementById('spinner')
    const message = document.getElementById('message')

    function showError(text) {
      spinner.style.display = 'none'
      document.querySelector('.error-icon')?.remove()
      const icon = document.createElement('div')
      icon.className = 'error-icon'
      icon.textContent = '⚠'
      document.getElementById('status').prepend(icon)
      message.textContent = text
    }

    function showVideo(hlsUrl) {
      document.getElementById('status').style.display = 'none'
      video.style.display = 'block'

      if (Hls.isSupported()) {
        const hls = new Hls({
          maxBufferLength: 30,
          startLevel: -1,       // auto quality selection
        })
        hls.loadSource(hlsUrl)
        hls.attachMedia(video)
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          // Don't autoplay — let user initiate
        })
        hls.on(Hls.Events.ERROR, (event, data) => {
          if (data.fatal) showError('Playback error. Please try refreshing.')
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Safari native HLS support
        video.src = hlsUrl
      } else {
        showError('Your browser does not support video playback.')
      }
    }

    async function loadVideo() {
      if (!videoId || videoId === 'embed') {
        return showError('Invalid video link.')
      }

      try {
        const res = await fetch(`${apiBase}/api/v1/videos/${videoId}`)
        if (res.status === 404) return showError('Video not found.')
        if (!res.ok) return showError('Could not load video. Try again.')

        const data = await res.json()

        if (data.status === 'ready') {
          showVideo(data.hlsUrl)
        } else if (data.status === 'error') {
          showError('This video could not be processed.')
        } else {
          // pending or transcoding — poll every 5 seconds
          message.textContent = 'Video is being processed...'
          setTimeout(loadVideo, 5000)
        }
      } catch (err) {
        showError('Network error. Please check your connection.')
      }
    }

    loadVideo()
  </script>
</body>
</html>
```

---

## HLS.js version pinning

Always pin HLS.js to an exact version:
```html
<!-- Good: pinned -->
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js"></script>

<!-- Bad: unpinned -->
<script src="https://cdn.jsdelivr.net/npm/hls.js/dist/hls.min.js"></script>
```

Use the SRI hash for production:
```html
<script
  src="https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js"
  integrity="sha384-..."
  crossorigin="anonymous">
</script>
```

---

## iframe embed code

Users copy this snippet to embed the video:

```html
<iframe
  src="https://your-domain.com/embed/VIDEO_ID"
  width="640"
  height="360"
  frameborder="0"
  allow="fullscreen"
  allowfullscreen>
</iframe>
```

The player is responsive (100% width, 100% height) so the iframe dimensions control the size.

---

## X-Frame-Options

The embed page MUST allow iframing from any domain. Set in Nginx:

```nginx
# In the outer nginx (reverse proxy), NOT in the player nginx
location /embed/ {
    add_header X-Frame-Options "";                          # remove default SAMEORIGIN
    add_header Content-Security-Policy "frame-ancestors *"; # allow all origins
    proxy_pass http://player:8080;
}
```

---

## Status polling

When a video is still transcoding, the player polls `/api/v1/videos/:id` every 5 seconds. This is simple and sufficient. If you want to push updates instead, use Server-Sent Events on the API side — but polling is fine for this use case.

---

## Player customization options (future)

The embed URL can accept query params for player configuration:
- `?autoplay=1` — autoplay (muted, for browser policy compliance)
- `?loop=1` — loop the video
- `?muted=1` — start muted

Read them in the player script:
```javascript
const params = new URLSearchParams(location.search)
if (params.get('autoplay') === '1') {
  video.muted = true  // browsers block unmuted autoplay
  video.autoplay = true
}
```
