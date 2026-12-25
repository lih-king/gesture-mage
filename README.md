# 手势法师 · Gesture Mage v2

Browser game that uses the webcam and MediaPipe hand tracking, with a mouse/keyboard fallback.

## Run locally

```bash
npm install
npm run dev
```

Production build and preview:

```bash
npm run build
npx vite preview --host 0.0.0.0 --port 4173
```

Camera access (`getUserMedia`) needs HTTPS or localhost.
