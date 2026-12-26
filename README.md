# tableread

Listen to an English-language screenplay with a different voice for each character. **tableread** runs Kokoro on your CPU and plays the read in your browser. No dedicated GPU, account, or API key is required.

![The Last Stop sample open in tableread with scene navigation, audio cache and cast controls](docs/preview.png)

## Quick start on Windows

1. Install 64-bit [Python 3.12](https://www.python.org/downloads/) with the Python launcher or enable **Add Python to PATH**.
2. Choose **Code → Download ZIP** on GitHub and extract the archive into a new folder.
3. Double-click **Start tableread.bat**. The first launch installs dependencies in a virtual environment and downloads the voice bank and speech model. Keep the terminal open.
4. Open [127.0.0.1:8765](http://127.0.0.1:8765) if the browser doesn't open automatically. Choose **Try a sample scene** or open a Final Draft XML file (`.fdx`).
5. To shut down, press **Ctrl+C** in the terminal. Closing the browser alone leaves the local server running.

## Listen and revise

- Caching starts on import. Press **Play** while audio is being prepared or wait for the cache to finish to avoid pauses on slower CPUs.
- Preview a voice and adjust each role's speed. Matching audio is reused across sessions. Changing text, voice or speed generates new audio for the affected lines.
- Click a cue to start there. Jump between scenes, listen to dialogue only, adjust pauses or set pronunciations.
- Choose MP3 or WAV, then **Export scene** or **Export all**. Use the download link to save another copy.

The included example, *Last Stop*, is an original two-scene script. The reader expects structured FDX elements. For PDF or plain text, export FDX from your screenwriting software first. Automated voices can misread names and stage directions.

## Local data and privacy

After initial setup, speech runs locally. The app listens on the loopback interface. Keep it local. GitHub hosts the source code, and the Python server is required for synthesis.

Models, cached speech and exports live under `%USERPROFILE%\.tableread` on Windows or `~/.tableread` on Linux. Set `TABLEREAD_HOME` before launch to choose another location outside the repository. Cached audio can contain private dialogue. To reclaim space, stop the server and remove the `cache` subfolder. Keep any exports you want to retain.

The browser remembers casting and pronunciation settings in local storage. Clear site data for the local address to forget these settings. Reopen your FDX after refreshing the page.

## Manual setup

From the project directory with Python 3.12 installed, run the following on Linux.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app.py
```

On Windows, use `py -3.12` for the first command and `.venv\Scripts\python.exe` for the remaining commands.

## Development

Run `python -m unittest discover -s tests -v` with the Python environment activated. The unit tests use stand-in audio and require no model download.

The browser bundle is checked in so users can skip Node.js. To change the interface, edit `player.jsx` or `index.html`. Rebuild after JSX changes with Node.js 22 and commit the updated `player.js`.

```sh
npm ci
npm run build
```

GitHub Actions runs Python tests on Windows and Linux and checks that the browser bundle matches its source. Use the included sample or synthetic dialogue in bug reports. Review staged files for personal scripts, recordings and local settings before sharing.

## Credits

Speech uses [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx). The app verifies the downloaded assets against SHA-256 checksums. MP3 export uses FFmpeg through imageio-ffmpeg. The bundled interface includes [React](React-LICENSE.txt). Third-party software and model files retain their respective licenses.
