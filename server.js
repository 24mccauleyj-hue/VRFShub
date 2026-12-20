==> Uploading build...
==> Compressed and uploaded 470 KiB build in 2s.
==> Build successful 🎉
==> Deploying...
==> Setting WEB_CONCURRENCY=1 by default, based on available CPUs in the instance
==> Running 'npm start'

> vrfs-hub@1.0.0 start
> node server.js

/opt/render/project/src/server.js:12
  const header = document.querySelector(".hub-header");
                 ^

ReferenceError: document is not defined
    at /opt/render/project/src/server.js:12:18
    at Object.<anonymous> (/opt/render/project/src/server.js:219:3)
    at Module._compile (node:internal/modules/cjs/loader:1968:14)
    at Object..js (node:internal/modules/cjs/loader:2108:10)
    at Module.load (node:internal/modules/cjs/loader:1690:32)
    at Module._load (node:internal/modules/cjs/loader:1480:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:261:19)
    at Module.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:173:5)
    at node:internal/main/run_main_module:33:47

Node.js v26.15.1
==> Running 'npm start'
==> Exited with status 1
==> Common ways to troubleshoot your deploy: https://render.com/docs/troubleshooting-deploys
==> Instance srv-dcjfeht9el5s739f04rg-w47tz restarted

> vrfs-hub@1.0.0 start
> node server.js

/opt/render/project/src/server.js:12
  const header = document.querySelector(".hub-header");
                 ^

ReferenceError: document is not defined
    at /opt/render/project/src/server.js:12:18
    at Object.<anonymous> (/opt/render/project/src/server.js:219:3)
    at Module._compile (node:internal/modules/cjs/loader:1968:14)
    at Object..js (node:internal/modules/cjs/loader:2108:10)
    at Module.load (node:internal/modules/cjs/loader:1690:32)
    at Module._load (node:internal/modules/cjs/loader:1480:12)
    at wrapModuleLoad (node:internal/modules/cjs/loader:261:19)
    at Module.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:173:5)
    at node:internal/main/run_main_module:33:47

Node.js v26.15.1
