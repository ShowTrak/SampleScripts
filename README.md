<div align="center">

<a href="https://showtrak.co.uk"><img src="https://showtrak.co.uk/images/logo.png" alt="ShowTrak Sample Scripts logo" width="128" height="128"></a>

# ShowTrak Sample Scripts

**Ready-made scripts for ShowTrak Server, for Windows, macOS and Linux.**

[Website](https://showtrak.co.uk) · [Scripts guide](https://showtrak.co.uk/docs/scripts) · [Discord](https://discord.gg/DACmwsbSGW)

[![Windows][badge-windows]](https://showtrak.co.uk) [![macOS][badge-macos]](https://showtrak.co.uk) [![Linux][badge-linux]](https://showtrak.co.uk)

</div>

Everyday jobs for the computers in your show, ready to run from
[ShowTrak Server](https://github.com/ShowTrak/ShowTrakServer). Each script works on Windows, macOS and
Linux, and ShowTrak Server picks the right version for each computer.

## Scripts

| Script | What it does |
| --- | --- |
| [Ensure Application Running](AppEnsureRunning) | Ensure an application is running; start it if not |
| [Restart Application](AppRestart) | Restart an application by process name and path |
| [Start Application](AppStart) | Start an application by full path |
| [Stop Application](AppStop) | Stop an application by process name |
| [Check Internet Connectivity](CheckInternet) | Ping a public DNS server to verify connectivity |
| [Clear Temp Files](ClearTemp) | Delete the current user's temporary files |
| [Flush DNS Cache](FlushDNS) | Flush the local DNS resolver cache |
| [Lock Client](LockClient) | Lock the screen. On a Mac it turns the display off, which locks the Mac only if it asks for a password as soon as the display turns off |
| [Open Website](OpenWebsite) | Open a website in the default browser |
| [Restart Client](RestartClient) | Restart the computer |
| [Resync System Time](ResyncTime) | Force time sync with configured NTP server(s) |
| [Ensure Service Running](ServiceEnsureRunning) | Start a service if it is not already running |
| [Restart Service](ServiceRestart) | Restart a service by name |
| [Start Service](ServiceStart) | Start a service by name |
| [Stop Service](ServiceStop) | Stop a service by name |
| [Shutdown Client](ShutdownClient) | Shut down the computer |
| [Sign Out Client](SignOutClient) | Sign the current user out |
| [Collect System Info](SystemInfo) | Save a system information report on the client |

## Using them

ShowTrak Server reads this collection directly: when you add a script, choose a sample script as
your starting point and adjust it to suit. See the [scripts guide](https://showtrak.co.uk/docs/scripts)
for how scripts, arguments and confirmations work.

Each folder holds a `Script.json` (name, icon, colour, timeout and which file to run on each
platform) and the script for each platform.

## Part of ShowTrak

| App | What it does |
| --- | --- |
| **[ShowTrak Server](https://showtrak.co.uk/software/server)** | Monitor and control every computer and show device from one screen. |
| **[ShowTrak Client](https://showtrak.co.uk/software/client)** | The lightweight app that lets ShowTrak Server watch and control a computer. |
| **[ShowTrak Timers](https://showtrak.co.uk/software/timers)** | Show timers run from the desk, a Stream Deck, QLab or any browser. |
| **[ShowTrak Portal](https://showtrak.co.uk)** | Show reports, schedules and team collaboration for live productions. |

Find everything at **[showtrak.co.uk](https://showtrak.co.uk)**.

## Support

Questions, ideas or problems? Join the [ShowTrak Discord](https://discord.gg/DACmwsbSGW) or [open an issue](https://github.com/ShowTrak/SampleScripts/issues).

[badge-windows]: https://img.shields.io/badge/Windows-0078D4?style=for-the-badge&logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMy40NDkgOS43NSAyLjF2OS40NTFIMG0xMC45NDktOS42MDJMMjQgMHYxMS40SDEwLjk0OU0wIDEyLjZoOS43NXY5LjQ1MUwwIDIwLjY5OU0xMC45NDkgMTIuNkgyNFYyNGwtMTIuOS0xLjgwMSIvPjwvc3ZnPg%3D%3D
[badge-macos]: https://img.shields.io/badge/macOS-000000?style=for-the-badge&logo=apple&logoColor=white
[badge-linux]: https://img.shields.io/badge/Linux-FCC624?style=for-the-badge&logo=linux&logoColor=black
