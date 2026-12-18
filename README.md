# QR Relay

Send text from one device to another through QR codes: a password or link from the sender to the receiver, with no server, account or paste bin in between. The data travels only from one screen to the other device's camera.

- **Send** (sender): type or paste text, or attach any file up to about 6.5 MB. Short text fits in one QR code; longer content plays as a sequence: each part once, then endless recovery codes (a fountain code), so a code the camera misses costs about one more code instead of a wait for the loop to come round.
- **Receive** (receiver): scans with the webcam, collects codes in any order, rebuilds missing parts from recovery codes, and verifies the result with a CRC32 checksum.
- **Auto speed** (optional): pick Auto on the sender, and turn on sound at the receiver. The receiver measures how many codes its camera reads at each setting, and moves the sender up or down a ladder of speeds and codes on screen by sound, settling on the most codes read a second.
- **Replay by sound** (optional): the receiver shows its live read rate, and can ask the sender for codes it missed with near-ultrasonic tones (17.6–19.2 kHz) from the receiver's speaker. The sender listens with its microphone, which needs HTTPS.

Everything runs in the browser. Nothing is uploaded or stored.

## Develop

```sh
npm install
npm run dev      # http://localhost:5188, also on your LAN
npm test         # transfer protocol self-check
npm run tunnel   # dev server + public HTTPS URL via Cloudflare quick tunnel
```

The camera needs HTTPS or localhost. Pushes to `main` deploy to GitHub Pages.
