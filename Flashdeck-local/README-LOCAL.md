# Run Flashdeck locally on Mac

You need Python 3.9 or newer. In Terminal, change to this folder, then run:

```sh
python3 server.py
```

Open http://127.0.0.1:8000 in your browser. Keep Terminal open while using Flashdeck. Press Control-C to stop the server. Run the same command to start it again.

The app saves cards, progress, settings, PDFs and pictures in `.flashdeck.sqlite3` in this folder. Back up this file while the server is stopped, or use the app's study pack export. Existing data from the hosted version is not included. Import a study pack from that version if you have one.

The server listens only on your computer. No API key, cloud account or package installation is required. If port 8000 is occupied, stop the other program using it before starting Flashdeck.
