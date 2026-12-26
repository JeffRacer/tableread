# tableread

Listen to an English-language screenplay with a different voice for each character. **tableread** runs Kokoro on your CPU and plays the read in your browser. No dedicated GPU, account, or API key is required.

![The Last Stop sample open in tableread with scene navigation, audio cache and cast controls](docs/preview.png)
*Sample screen with simulated cache progress. Actual speeds depend on your CPU and line length.*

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

## Character descriptions

Choose a voice, expand **+ Character description** under the role, and type a few positive keywords. Try **Heart** at 1× with *44, soft spoken*. The panel shows the recognized words and effective settings. Select **Preview** to audition one line, then **Apply** to use the direction in playback, background caching and future exports. Select **Clear** then **Apply** to restore the original settings.

| Direction | Adjustment |
| --- | --- |
| soft spoken, quiet, gentle, hushed | 5% slower, −3 dB, warmer tone, 60 ms more after each line |
| firm, assertive, loud, projecting | +2 dB and a brighter tone |
| slow, measured, deliberate | 12% slower |
| quick, brisk, fast, rapid | 12% faster |
| warm, mellow, muted | Soften high frequencies |
| bright, crisp | Emphasize high frequencies |
| hesitant, thoughtful, long pauses | Add 300 ms after each line |

Explicit pace, tone and pause choices override the corresponding defaults of soft spoken or firm. Rate multiplies the role’s speed. Use one choice per category. A single-line preview demonstrates the sound. To judge the spacing, play several lines.

Descriptions use keyword matching. The model does not interpret arbitrary acting instructions, negation or exact ages. Other words remain silent casting notes. Descriptions are saved locally by role name across scripts in this browser. Only effective audio settings affect the cache. Changing a note or a trailing pause reuses existing speech.

## Cache settings

Open **Audio cache** after importing a script. Background workers share a single speech model. More workers can increase throughput, but can also increase CPU load and memory use.

| Performance | Background workers | When to use it |
| --- | --- | --- |
| Auto (default) | 1, 2 or 4 | Tune on the first sufficiently long uncached queue |
| Eco | 1 | Keep other apps responsive |
| Balanced | 2 | Try a moderate amount of parallel work |
| Performance | 4 | Try higher throughput on a well-cooled laptop or desktop |

Auto considers two workers on systems with at least four logical CPUs and four workers on systems with at least eight. It times groups of four new clips per setting, weights the result by text length, and remembers the fastest setting until the server stops. A short queue starts with one or two workers if no measurement is available. Results are approximate because different lines take different amounts of time. Eco still allows one job to use multiple CPU threads.

- **Entire script** starts at the selected scene or clicked line, continues to the end and wraps around to earlier uncached lines. Playback and export keep screenplay order.
- **Current scene** limits background work to the scene in view. Playback can continue into the next scene. Full export still includes every selected line.
- **Pause caching** lets active jobs finish. Playback, voice previews and exports can still request audio. Settings are remembered in this browser.
- The percentage counts ready cues, including repeats and previously saved audio. Lines per minute measures newly completed background clips, counting duplicates once. Time remaining is an estimate for the current queue and updates after a clip finishes. Switching settings or jumping to a scene restarts the estimate.

To compare performance on your own machine, use the same scene with a fresh data directory for each run. Previously generated audio is reused across modes and can make a second run appear much faster.

## Local data and privacy

After initial setup, speech runs locally. The app listens on the loopback interface. Keep it local. GitHub hosts the source code, and the Python server is required for synthesis.

Models, cached speech and exports live under `%USERPROFILE%\.tableread` on Windows or `~/.tableread` on Linux. Set `TABLEREAD_HOME` before launch to choose another location outside the repository. Cached audio can contain private dialogue. To reclaim space, stop the server and remove the `cache` subfolder. Keep any exports you want to retain.

The browser remembers cache preferences, casting and pronunciation settings in local storage. Clear site data for the local address to forget these settings. Reopen your FDX after refreshing the page.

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
