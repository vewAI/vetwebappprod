# OpenSpline Real-Time Talking Avatar Integration Guide

This branch (`experiment/openspline-avatar`) introduces support for **OpenSpline**, an open-source real-time talking avatar engine, synchronized with **Google Gemini Multimodal Live API** audio output.

---

## 1. Architecture Overview

```
 ┌──────────────────────┐         PCM Audio Chunks
 │  Gemini Live Voice   ├─────────────────────────────────────────┐
 └──────────┬───────────┘                                         │
            │                                                     ▼
            │                                           ┌───────────────────┐
            │ Audio playback                            │ OpenSpline Worker │
            ▼                                           │  (Lipsync Model)  │
┌──────────────────────┐                                └─────────┬─────────┘
│   useAudioPlayer     │                                          │ WebRTC Video
│ (Browser AudioCtx)   │                                          │ Stream
└──────────────────────┘                                          ▼
                                                       ┌─────────────────────┐
                                                       │  <OpenSplineAvatar> │
                                                       │   (@openspline/react│
                                                       └─────────────────────┘
```

1. **Gemini Live Engine**: Continuously streams 24 kHz / 16 kHz audio PCM back to the client.
2. **OpenSpline Avatar Session (`/api/live/avatar/session`)**: Takes the persona's portrait image (`persona.portraitUrl`) and opens a WebRTC/WebSocket session with the OpenSpline engine.
3. **Graceful Fallback**: If an OpenSpline worker is not running or not configured, the UI seamlessly falls back to the existing 2D animated portrait with reactive audio waveform glow.
4. **Interactive Toggle**: Users can toggle between **"OpenSpline Live"** (video avatar) and **"2D Portrait"** with one click directly in the persona header.

---

## 2. Configuration & Environment Variables

Add the following to your `.env.local`:

```bash
# OpenSpline Server Endpoint (local GPU worker or cloud instance)
OPENSPLINE_SERVER_URL=http://localhost:8000

# Optional API key if using authenticated OpenSpline Cloud
OPENSPLINE_API_KEY=your_api_key_here

# Optional: set to true to test UI states and toggle controls without a local GPU worker
OPENSPLINE_MOCK=false
```

---

## 3. Running OpenSpline Locally (Self-Hosted Worker)

OpenSpline can run locally on an NVIDIA GPU (RTX 3060/4060 or higher recommended):

### Option A: Using Python / Pip
```bash
# In a dedicated Python 3.10+ virtualenv:
pip install openspline torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu121

# Start the WebRTC avatar server on port 8000
python -m openspline.server --port 8000 --model lite
```

### Option B: Using Docker
```bash
docker run --gpus all -p 8000:8000 -e PORT=8000 openspline/worker:latest
```

---

## 4. Frontend Components

* **[`features/live/components/OpenSplineAvatar.tsx`](file:///C:/Users/Usuario/Developer/vetwebappprod/features/live/components/OpenSplineAvatar.tsx)**: React component wrapping `@openspline/react`. Handles auto-connection, state transitions (`connecting`, `ready`, `fallback`), and portrait fallback rendering.
* **[`app/api/live/avatar/session/route.ts`](file:///C:/Users/Usuario/Developer/vetwebappprod/app/api/live/avatar/session/route.ts)**: Next.js API route establishing ephemeral avatar sessions with the OpenSpline server.
* **[`features/live/components/persona-header.tsx`](file:///C:/Users/Usuario/Developer/vetwebappprod/features/live/components/persona-header.tsx)**: Embedded in the Live Consultation interface, displaying the avatar alongside persona name, clinical role, and stage badges.
