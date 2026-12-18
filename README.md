# QR Relay

Send text from one device to another through QR codes: a password or link from your phone to your laptop, with no server, account or paste bin in between. The data travels only from one screen to the other device's camera.

- **Send** (phone): type or paste text, or attach any file up to about 6.6 MB. Short text fits in one QR code; longer text plays as a looping sequence.
- **Receive** (laptop): scans with the webcam, collects codes in any order, and verifies the result with a CRC32 checksum.
- **Replay by sound** (optional): the receiver shows its live read rate, and can ask the phone for codes it missed with near-ultrasonic tones (17.6–19.2 kHz) from the laptop speaker. The phone listens with its microphone, which needs HTTPS.

Everything runs in the browser. Nothing is uploaded or stored.

## Develop

```sh
npm install
npm run dev      # http://localhost:5188, also on your LAN
npm test         # transfer protocol self-check
npm run tunnel   # dev server + public HTTPS URL via Cloudflare quick tunnel
```

The camera needs HTTPS or localhost. Pushes to `main` deploy to GitHub Pages.
