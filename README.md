# tableread

Listen to an English-language screenplay with a different voice for each character. **tableread** runs locally with Kokoro or optional Piper draft voices and plays the read in your browser. No dedicated GPU, account, or API key is required.

![The Last Stop sample open in tableread with scene navigation, audio cache and cast controls](docs/preview.png)
*Sample screen with simulated cache progress. Actual speeds depend on your CPU and line length.*

## Quick start on Windows

1. Install 64-bit [Python 3.12](https://www.python.org/downloads/) with the Python launcher or enable **Add Python to PATH**.
2. Choose **Code → Download ZIP** on GitHub and extract the archive into a new folder.
3. Double-click **Start tableread.bat**. The first launch installs dependencies in a virtual environment and downloads the voice bank and speech model. Keep the terminal open.
4. Open [127.0.0.1:8765](http://127.0.0.1:8765) if the browser doesn't open automatically. Choose **Try a sample scene** or open a Final Draft XML file (`.fdx`).
5. To shut down, press **Ctrl+C** in the terminal. Closing the browser alone leaves the local server running.

## Fast draft for CPU laptops

Choose **Voice engine → Fast draft · CPU** before opening a script. If GPU mode is active, select CPU first. The first switch asks permission to download a separate 79 MB English voice model and its configuration from Hugging Face. The app verifies both files using SHA-256, stores them in the local data folder under `fast`, and reuses them offline. No additional Python package is required. Normal startup still checks the Kokoro model and voice bank.

- Roles automatically receive distinct numbered draft speakers. Try a voice from 1 to 904 in the Cast section, press Enter and preview it. Voice quality varies. These are different recordings and speaker identities from Kokoro.
- Switch back to Kokoro for the original voice choices, word-level emphasis, and overlapping synthesis for long passages. The two engines have separate voice assignments and audio cache keys. Speed, character descriptions and pause preferences are shared. No cache clear is needed.
- Fast draft uses the CPU. Auto starts with two workers on systems with four or more logical CPUs and one otherwise. Long text is divided into short phrases. The engine preserves speed, tone, gain and spacing controls. Some punctuation and acting cues will sound different.
- The active engine is used for previews, playback, new exports and measured scene durations. An old job may still finish after switching. For a quick listen, choose **Current scene** and optionally **Dialogue only**. For a final read, choose Kokoro and let the selected scene finish caching.
- The selected voice engine is remembered in this browser. New installations default to Kokoro. If a draft download fails, Kokoro stays available. ONNX Runtime telemetry is disabled before starting inference sessions.

The optional model is [Piper LibriTTS-R medium](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/libritts_r/medium). Its [model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/libritts_r/medium/MODEL_CARD) credits the [LibriTTS-R dataset](https://www.openslr.org/141/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Model weights are downloaded separately. The app converts 22,050 Hz output to 24,000 Hz mono to match existing exports.

## CPU or GPU

Every server launch starts on **CPU**. The Device menu at the top works before or after import. Changing devices stops playback. Existing clips stay available, and uncached lines use the selected device. Switching during an export is disabled.

Both GPU options are experimental and require Windows x64 with 64-bit Python 3.11–3.14. Choose **Kokoro** before selecting a device.

- **NVIDIA CUDA** uses [ONNX Runtime GPU](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html) with CUDA 12 and cuDNN 9. Use a compatible NVIDIA GPU and driver. Allow several GB for downloads and installation. Extract to a short path such as `C:\tableread` to avoid Windows path length issues.
- **GPU · DirectML** uses the default DirectX 12 adapter, which may be integrated graphics.

1. Confirm the optional download. Each runtime installs separately under `.venv` from PyPI. Both share a SHA-256 verified [full-precision Kokoro model](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) (326 MB) in the local data folder. CPU keeps its smaller INT8 model.
2. Watch the terminal for progress. After downloads, the worker has five minutes to start, synthesize test speech and confirm GPU execution. **GPU active** means at least one operation ran on the selected provider. Some work may still run on CPU.
3. Select **CPU** to switch back. On failure, the app returns to CPU. If startup fails, record the stage and error or exit code, along with any preceding terminal errors. A timeout alone cannot identify a driver issue. If synthesis fails, the line is retried on CPU.

GPU mode uses one synthesis worker because [DirectML requires sequential calls per session](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html). CPU performance settings return when you switch back. GPU mode uses additional memory and can be slower on integrated graphics. To compare speeds, time the same scene with matching delivery and voices in two fresh data folders, one per device. Choose the device before import and exclude initial setup time. A second playback from the same cache measures disk access instead of synthesis.

## Listen and revise

- Caching starts on import. Press **Play** while audio is being prepared or wait for the cache to finish to avoid pauses on slower CPUs.
- Preview a voice and adjust each role's speed. Matching audio is reused across sessions. Changing text, voice or speed generates new audio for the affected lines.
- Click a cue to start there. Jump between scenes, listen to dialogue only, adjust pauses or set pronunciations.
- Choose MP3 or WAV, then **Export scene** or **Export all**. Use the download link to save another copy.

The included example, *Last Stop*, is an original two-scene script. The reader expects structured FDX elements. For PDF or plain text, export FDX from your screenwriting software first. Automated voices can misread names and stage directions.

## Script analysis

Open an FDX and select **Script analysis** beside the title. Playback pauses and audio caching continues. Select a scene or a dialogue match to return to that point in the reader. All analysis runs locally.

![The analysis dashboard showing scene lengths and dialogue balance for Last Stop](docs/analysis.png)
*Illustrative timing data from test clips.*

- **Runtime** follows the active reading options and the full WAV export, including line and scene pauses. Missing clips use an estimate of 150 words per minute adjusted for voice speed. Look for ≈ and the measured clip count. Times update every five seconds while clips are missing. Choose Entire script to prepare all clips. Times are rounded individually to the nearest second and describe the table read, not the finished film.
- **Scene duration** shows every scene, with a longest-first sort and an adjustable flag starting at three minutes. An up arrow marks a scene above the chosen target.
- **Pacing heatmap** colors scenes by written word balance. Orange means mostly action, mint means mostly dialogue and gray means no counted words. Narrated text includes action, transitions and other prose. Headings and parenthetical directions are excluded.
- **Dialogue** ranks speaking roles by share of written dialogue words. Each row shows line count, scene count and spoken duration excluding added pauses. A line is one FDX dialogue paragraph.
- **Repeated phrases** scans three to eight words by default, plus exact longer lines. Lower the minimum to find short expressions. Search or filter by speaker, expand a phrase and select a highlighted occurrence. Counts are per distinct dialogue paragraph.
- **Interactions** connects speakers who have dialogue in the same scene. Choose a character or a partner to change the center. Select a numbered link to open that shared scene. Silent appearances are excluded, and a shared scene does not necessarily imply direct conversation.

Text counts always cover the full draft, including when listening in Dialogue only mode. The dashboard does not render extra clips or change your cache scope.

## Writing review

Choose **Script analysis** and open one of the three review sections. The checks run locally on the imported text without a second AI model. They suggest passages to examine. They cannot determine whether a creative choice is an error. Select a finding to return to that part of the script.

![Speaking and action presence across a synthetic twelve-scene draft](docs/review.png)

### Dialogue review

| Tool | How to use it |
| --- | --- |
| Voice similarity | Compare written dialogue across pairs of speakers. The score combines word-frequency cosine similarity (75%) and five line-level patterns (25%). Scores are descriptive. Samples under 50 words per speaker are hidden until enabled. |
| Long speeches | Combine uninterrupted dialogue from the same speaker and adjust the minimum word count. |
| Filler words | Inspect highlighted occurrences, filter by speaker, lower the use threshold or add custom terms. |
| Vocabulary | Review a speaker’s frequent content words and repeated two- and three-word phrases. |
| Dialogue rhythm | Look for stretches of strictly alternating speakers with no intervening action. |
| Exposition | Check longer lines with backstory phrases or numerical detail, multiple explanatory cues and extended multi-sentence speeches. |
| Parentheticals | Adjust the threshold for the percentage of dialogue paragraphs containing attached directions. |
| Name overuse | Look for punctuation-delimited names of other speakers, grouped by speaker and addressee. |

### Story structure

| Tool | How to use it |
| --- | --- |
| Presence | Compare speaking scenes, action mentions and gaps. Select a numbered cell to read the scene. |
| Act breakdown | Mark the starts of acts after Act 1. Compare scene ranges, word counts and table read runtimes. |
| Beat tracker | Tag one or more beats per scene and add notes. |
| Tension curve | Give scenes ratings from 1 to 10. Only rated scenes contribute points. |
| Scene purpose | Assign multiple categories or describe a custom purpose in the note. |
| Short scenes | Find runs of three or more scenes shorter than the selected table read threshold. |
| Visual balance | Check extended runs of action or dialogue within a scene by word count. |
| Opening ten pages | Review opening statistics, first dialogue, longest speech and scene list. An explicit page 11 marker on an FDX paragraph (PageNumber or Page) takes precedence over estimated pagination. Otherwise a 55-line layout with approximate wrapping is used. Select the final paragraph of page 10 manually to match a printed draft. The boundary is paragraph-level. |

### Continuity

| Tool | How to use it |
| --- | --- |
| Character names | Compare speaker spellings for spacing, punctuation, adjacent transpositions and single-letter differences. |
| Locations | Compare headings after removing interior/exterior and known time markers. Review both original headings. |
| Time of day | Follow the heading time cues in scene order or filter to one time. |
| Introductions | Find speakers without an earlier exact name mention in action. Nicknames, off-screen dialogue and action references can affect the results. |
| Absences | Find extended gaps after a speaking role appears, including absences through the end of the draft. |
| Props | Enter a prop name to track its mentions in action and dialogue. Add aliases separately. |
| Setups & payoffs | Add a setup at a scene and optionally link its payoff. Review the unresolved count and links in reverse order. |
| Story timeline | Enter fictional dates and times. Check decreasing dates, decreasing times on the same date and obvious time-of-day mismatches. Flashbacks can intentionally produce warnings. |

### Saving your review

The reader saves act starts, beats, notes, ratings, purpose tags, story dates and times, props, setup links and the opening cutoff in this browser’s local storage. Use the same browser profile and local address to resume. Drafts are identified by the imported scene, narration and dialogue content, including attached parentheticals. Renaming an unchanged file preserves its notes. Changed content starts a separate review to avoid attaching notes to the wrong scenes. The app leaves the FDX untouched. Clearing the audio cache keeps your notes. Clearing browser site data removes them.

## Delivery modes

Choose **Reading options → Delivery**. Try the sample and compare Leo’s first question in Natural and Expressive. The choice is saved in this browser. Changing modes stops playback, updates the cache queue and applies to voice previews and future WAV and MP3 exports.

| Mode | What you hear |
| --- | --- |
| Standard | Original cue timing and character settings. Parentheticals stay silent. |
| Natural (default) | Subtle variation in pace and level, shorter handoffs after interruptions, longer pauses for ellipses, and timed beats. |
| Expressive | Natural delivery with stronger variation and keyword-based acting cues for the next dialogue paragraph. |

In Natural and Expressive, question marks reach the voice engine, exclamations boost energy and mixed-case lines can give ALL CAPS words a slight volume lift when word timings align. Very long cues (360 or more phoneme characters) use overlapping synthesis windows. This can take longer on a CPU. Each dialogue paragraph keeps its own voice and remains independently cacheable.

Use Final Draft **Parenthetical** elements before dialogue. The reader displays them silently. A beat or pause adds space after the preceding spoken line. In Expressive, *whispering* and *under her breath* soften the voice, *nervously* speeds up the line, *hesitating* slows it down, and *angrily* adds brightness and level. These are delivery adjustments. Kokoro cannot guarantee a specific emotion, a physical whisper, or a rising pitch on every question. Unsupported notes stay silent. Variation is repeatable for each line.

### Upgrading from 0.3

Stop the old server with Ctrl+C before launching this version from a fresh folder. The first launch downloads the [timing-enabled Kokoro CPU model](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1) into the local data folder’s `v1.1` directory (about 114 MB). The existing voice bank, earlier model and exports are preserved. Standard can reuse matching legacy clips. Natural and Expressive prepare new audio where the settings differ. Cache storage can grow when you compare multiple modes.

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

Open **Audio cache** after importing a script. On CPU, background workers share a single speech model. More workers can increase throughput, but can also increase CPU load and memory use.

| Performance | Background workers | When to use it |
| --- | --- | --- |
| Auto (default) | 1, 2 or 4 | Tune on the first sufficiently long uncached queue |
| Eco | 1 | Keep other apps responsive |
| Balanced | 2 | Try a moderate amount of parallel work |
| Performance | 4 | Try higher throughput on a well-cooled laptop or desktop |

Auto starts with two workers on systems with at least four logical CPUs. Tuning runs for at most 20 seconds. If the comparison takes longer, the queue continues at two workers (one on smaller systems). This limit applies to tuning only. An individual speech job can take longer. Auto considers two workers on systems with at least four logical CPUs and four workers on systems with at least eight. It times groups of four new clips per setting, weights the result by text length, and remembers the fastest setting until the server stops. A short queue starts with one or two workers if no measurement is available. Results are approximate because different lines take different amounts of time. Eco still allows one job to use multiple CPU threads.

- **Entire script** starts at the selected scene or clicked line, continues to the end and wraps around to earlier uncached lines. Playback and export keep screenplay order.
- **Current scene** limits background work to the scene in view. Playback can continue into the next scene. Full export still includes every selected line.
- **Pause caching** lets active jobs finish. Playback, voice previews and exports can still request audio. Settings are remembered in this browser.
- The percentage counts ready cues, including repeats and previously saved audio. Lines per minute measures newly completed background clips, counting duplicates once. Time remaining is an estimate for the current queue and updates after a clip finishes. Switching settings or jumping to a scene restarts the estimate.

To compare performance on your own machine, use the same scene with a fresh data directory for each run. Previously generated audio is reused across modes and can make a second run appear much faster.

## If caching looks stuck

The status shows active jobs and how long the longest job has been running. An ETA appears after the first background clip completes. A long opening paragraph can take minutes on a CPU. If a line fails, check the error shown under the progress bar and retry after correcting the issue.

1. Try **Balanced** to bypass tuning, **Current scene** for a smaller queue and **Standard** for the simplest speech processing.
2. For a fresh start, choose **Clear cache** on the welcome screen or under **Audio cache**. Confirm to stop playback, pause background generation, reset Auto and remove generated speech and partial audio for **all scripts**. This keeps scripts, exports, models and settings. Cache clearing is disabled during export.
3. Choose **Resume caching** to rebuild the selected scope. Work already running inside the speech engine may finish first. Its old output is discarded. Locked files are reported separately.
4. If the local server stops responding, close its terminal and start the launcher again. Use one server and one player tab at a time.

## Local data and privacy

After initial setup, speech runs locally. The app listens on the loopback interface. Keep it local. GitHub hosts the source code, and the Python server is required for synthesis.

Models, cached speech and exports live under `%USERPROFILE%\.tableread` on Windows or `~/.tableread` on Linux. Set `TABLEREAD_HOME` before launch to choose another location outside the repository. Cached audio can contain private dialogue. Use **Clear cache** to reclaim space. Keep any exports you want to retain.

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

Run `node --test tests/delivery.test.mjs tests/metrics.test.mjs tests/review.test.mjs` for delivery and review checks and `python -m unittest discover -s tests -v` with the Python environment activated. The unit tests use stand-in audio and require no model download.

The browser bundle is checked in so users can skip Node.js. To change the interface, edit `player.jsx`, `analysis.jsx`, `review.jsx`, `review.mjs`, `metrics.mjs`, `delivery.mjs` or `index.html`. Rebuild after JavaScript or JSX changes with Node.js 22 and commit the updated `player.js`.

```sh
npm ci
npm run build
```

GitHub Actions runs Python tests on Windows and Linux and checks that the browser bundle matches its source. Use the included sample or synthetic dialogue in bug reports. Review staged files for personal scripts, recordings and local settings before sharing.

## Credits

Speech uses [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx). The app verifies the downloaded assets against SHA-256 checksums. MP3 export uses FFmpeg through imageio-ffmpeg. The bundled interface includes [React](React-LICENSE.txt). Third-party software and model files retain their respective licenses.

### Windows CUDA troubleshooting

Version 0.8.3 adds the local NVIDIA DLL directories to the GPU worker's PATH and explicitly loads the cuDNN tensor engine when present. The system PATH is unchanged. To upgrade from 0.8.2, stop the server and copy the contents of the new tableread folder over the old one. Preserve the existing .venv folder.

If CUDA fails and the terminal reports **No local cudnn_engines_tensor_ir64_9.dll found**, close the app and run **Repair cuDNN.bat**. This optional repair downloads the matching cuDNN wheel if the installed package lists the missing file. It restores only that DLL. If the file was found but failed to load, keep the Windows error number for diagnosis. Replacing an existing file is outside the scope of this repair.
