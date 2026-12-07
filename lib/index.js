/*!
 * Copyright (c) 2017-2026 Digital Bazaar, Inc.
 */
import {WebAppContext} from 'web-request-rpc';

import {_createInteract} from './interact.js';
import {CredentialHandler} from './CredentialHandler.js';
import {CredentialHandlers} from './CredentialHandlers.js';
import {CredentialManager} from './CredentialManager.js';
import {CredentialsContainer} from './CredentialsContainer.js';
import {PermissionManager} from './PermissionManager.js';
import {WebCredential} from './WebCredential.js';

const DEFAULT_MEDIATOR_ORIGIN = 'https://authn.io';

// export classes for testing/TypeScript
export {
  CredentialHandler,
  CredentialManager,
  WebCredential
};

let loaded;
export async function loadOnce(options) {
  if(loaded) {
    return loaded;
  }

  loaded = true;
  return load(options);
}

export async function load(options = {
  setGlobal: true,
  mediatorOrigin: DEFAULT_MEDIATOR_ORIGIN
}) {
  _assertSecureContext();

  let mediatorUrl;
  // when `true` (the default), the polyfill installs itself on the global
  // environment (`navigator.credentials`, `navigator.credentialsPolyfill`,
  // and `globalThis.chapi`); when `false`, it attaches nothing and only
  // returns the polyfill so callers can wire it up however they like
  let setGlobal = true;
  if(typeof options === 'string') {
    // backwards compatibility (`options` used to be a string expressing the
    // full mediator URL)
    mediatorUrl = options;
  } else {
    // otherwise `options` must be an object; validate each option
    // independently
    if(!(options && typeof options === 'object')) {
      throw new Error('"options" must be an object or a string.');
    }
    if(typeof options.mediatorOrigin !== 'string') {
      throw new Error(
        '"options.mediatorOrigin" must be a string expressing the ' +
        'origin of the mediator.');
    }
    mediatorUrl = `${options.mediatorOrigin}/mediator`;
    if(options.setGlobal !== undefined) {
      setGlobal = options.setGlobal;
    }
  }

  // derive the mediator origin from the mediator URL; the one-click handoff
  // page lives at `${mediatorOrigin}/mediator/handoff`
  const mediatorOrigin = new URL(mediatorUrl, window.location.href).origin;
  const handoff = {
    url: `${mediatorOrigin}/mediator/handoff`,
    // set when the mediator says that it uses a handoff window; a mediator
    // that does not need one, or does not have the feature, never says so
    available: false
  };
  // temporarily still using this for setting permissions and other
  // non-get/store APIs
  const appContext = new WebAppContext();
  const injector = appContext.createWindow(mediatorUrl, {
    className: 'credential-mediator',
    // 30 second timeout for loading the mediator
    timeout: 30000
  });

  window.addEventListener('message', event => {
    // only the mediator frame that this polyfill created may announce
    if(event.origin !== mediatorOrigin || !event.data ||
      event.data.type !== 'chapi-handoff' ||
      event.source !== appContext.control?.handle) {
      return;
    }
    handoff.available = event.data.available === true;
  });

  // ensure backdrop is transparent by default
  const style = document.createElement('style');
  style.appendChild(document.createTextNode(
    `dialog.web-app-window.credential-mediator > .web-app-window-backdrop {
      background-color: rgba(0, 0, 0, 0.25);
    }`));
  document.body.appendChild(style);

  const polyfill = {};

  // TODO: only expose certain APIs when appropriate
  polyfill.permissions = new PermissionManager(injector);
  polyfill.CredentialHandlers = new CredentialHandlers(injector);
  polyfill.CredentialHandler = CredentialHandler;
  polyfill.CredentialManager = CredentialManager;
  polyfill.credentials = new CredentialsContainer(injector, {handoff});

  polyfill.WebCredential = WebCredential;

  // the simplified `interact()` API, bound to this polyfill's credentials
  // container; always available on the returned polyfill (`polyfill.chapi`)
  // and, when installing, recommended as the global `globalThis.chapi` so
  // callers can use either without composing a full request object themselves
  const chapi = {
    // only `interact()` uses the one-click flow; `get()` and `store()` are
    // unchanged
    interact: _createInteract({credentials: {
      get: (request, {signal} = {}) =>
        polyfill.credentials._get(request, {handoff: true, signal})
    }})
  };
  polyfill.chapi = chapi;

  if(!setGlobal) {
    // do not attach anything globally; just return the polyfill
    return polyfill;
  }

  // expose polyfill
  navigator.credentialsPolyfill = polyfill;
  globalThis.chapi = chapi;

  // polyfill
  if('credentials' in navigator) {
    navigator.credentials.get = polyfill.credentials.get.bind(
      polyfill.credentials);
    navigator.credentials.store = polyfill.credentials.store.bind(
      polyfill.credentials);
  } else {
    navigator.credentials = polyfill.credentials;
  }

  // set up proxy for `navigator.credentials`, to ensure subsequent changes
  // to it do not prevent the polyfill from running
  const navCredentialsProxy = new Proxy(navigator.credentials, {
    set(obj, prop, value) {
      if(prop in polyfill.credentials._nativeCredentialsContainer) {
        // replace underlying function, keeping credentials polyfill intact
        polyfill.credentials._nativeCredentialsContainer[prop] = value;
      } else {
        obj[prop] = value;
      }
      // success
      return true;
    }
  });

  try {
    Object.defineProperty(navigator, 'credentials', {
      value: navCredentialsProxy,
      writable: true
    });
  } catch {
    // on WebKit, `navigator.credentials` is a non-configurable property
    // that cannot be redefined as a data property; fall back to plain
    // assignment and, if that also fails, continue without the proxy --
    // `get` and `store` have already been replaced on the existing
    // `navigator.credentials` above, so only the protection against
    // subsequent overwrites of `navigator.credentials` itself is lost
    try {
      navigator.credentials = navCredentialsProxy;
    } catch {
      // ignore; continue without overwrite protection
    }
  }

  window.CredentialManager = CredentialManager;
  window.WebCredential = WebCredential;

  return polyfill;
}

function _assertSecureContext() {
  if(!window.isSecureContext) {
    throw new DOMException('SecurityError', 'The operation is insecure.');
  }
}
