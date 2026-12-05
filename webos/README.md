# Aurora for LG webOS

The same web app as on Android TV, packaged for webOS (tested on an LG C3, webOS 23).

## Build the package

```sh
cd ../web && npm install && npm run build   # build the web app
cd ../webos && npm install                  # LG's command-line tools (@webos-tools/cli)
node make-app.mjs                           # assemble webos/app (appinfo.json, icons, app.js)
npx ares-package app -o out                 # → out/tv.aurora.app_<version>_all.ipk
```

## Install on the TV (Developer Mode)

1. On the TV install **Developer Mode** from the LG Content Store and sign in with a (free) LG developer account.
2. Turn on **Dev Mode Status** and **Key Server**, restart the TV when asked.
3. `npx ares-setup-device --add tv --info "{'host':'<TV IP>','port':'9922','username':'prisoner'}"`
4. `npx ares-novacom --device tv --getkey` (enter the passphrase shown by the Developer Mode app)
5. `npx ares-install --device tv out/tv.aurora.app_<version>_all.ipk`
6. `npx ares-launch --device tv tv.aurora.app`

A Developer Mode session lasts about 50 hours: extend it from the Developer Mode app on the TV ("Extend"),
otherwise apps installed this way are removed. A rooted TV running Homebrew Channel can install the `.ipk` without this limit.

## Remote

- Arrows, OK, Back and media keys work as on Android TV.
- Magic Remote: pointing highlights, click opens, holding the click opens the context menu, the wheel scrolls row by row.
- In the player: click the picture to pause / play, click the bar to jump there.
