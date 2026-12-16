/*!
 * Wrapper for native CredentialsContainer that uses remote Credential Mediator
 * for WebCredential-related operations.
 *
 * Copyright (c) 2017-2026 Digital Bazaar, Inc.
 */
import {WebCredential} from './WebCredential.js';

// RPC timeouts, 0 = indefinite
const CREDENTIAL_GET_TIMEOUT = 0;
const CREDENTIAL_STORE_TIMEOUT = 0;

export class CredentialsContainer {
  constructor(injector, {handoffUrl} = {}) {
    // URL of the mediator's handoff page, for the one-click flow; the page is
    // opened synchronously from the user's click so the mediator can adopt
    // the window
    this._handoffUrl = handoffUrl || null;
    this._handoffWindowOpen = false;
    this._nativeCredentialsContainer = {
      get: navigator.credentials && navigator.credentials.get &&
        navigator.credentials.get.bind(navigator.credentials),
      store: navigator.credentials && navigator.credentials.store &&
        navigator.credentials.store.bind(navigator.credentials)
    };

    this._init = (async () => {
      this._remote = (await injector).get('credentialsContainer', {
        functions: [
          {name: 'get', options: {timeout: CREDENTIAL_GET_TIMEOUT}},
          {name: 'store', options: {timeout: CREDENTIAL_STORE_TIMEOUT}}
        ]
      });
    })();
  }

  async get(/*CredentialRequestOptions*/ options = {}) {
    return this._get(options);
  }

  // `handoff: true` is the one-click flow, used by `interact()` only: spend
  // this click's transient activation to open the mediator handoff window
  // now, before any `await`. The mediator iframe adopts it and opens the
  // wallet chooser with no second click. Must run in the click's synchronous
  // run. An abort of `signal` closes the window at once: the caller stops
  // waiting then, and the request itself may never settle.
  async _get(options, {handoff = false, signal} = {}) {
    if(options.web) {
      const handoffWindow = handoff ? this._openHandoffWindow() : null;
      const onAbort = () => this._closeHandoffWindow(handoffWindow);
      signal?.addEventListener('abort', onAbort, {once: true});
      try {
        await this._init;
        // the caller stopped waiting while the mediator loaded: send nothing
        signal?.throwIfAborted();
        const credential = await this._remote.get(
          ...this._withHandoff([options], handoffWindow));
        if(!credential) {
          // no credential selected
          return null;
        }
        // TODO: validate credential
        return new WebCredential(credential.dataType, credential.data);
      } finally {
        signal?.removeEventListener('abort', onAbort);
        this._closeHandoffWindow(handoffWindow);
      }
    }
    if(this._nativeCredentialsContainer.get) {
      return this._nativeCredentialsContainer.get(options);
    }
    throw new DOMException('Not implemented.', 'NotSupportedError');
  }

  // adds the handoff window's nonce to the parameters of a request, so the
  // mediator knows which window belongs to that request
  _withHandoff(params, handoffWindow) {
    return handoffWindow ?
      [...params, {handoffNonce: handoffWindow.nonce}] : params;
  }

  // open the mediator handoff window using the current user activation.
  // Returns `{handle, nonce}`, or `null` (the two-click flow is used) when
  // there is no activation or the browser blocks the open.
  _openHandoffWindow() {
    try {
      // one handoff window at a time for this page: the mediator instance in
      // this page's iframe runs one request at a time. Each other tab has its
      // own mediator instance and its own handoff window.
      if(!this._handoffUrl || this._handoffWindowOpen) {
        return null;
      }
      const active = navigator.userActivation ?
        navigator.userActivation.isActive : true;
      if(!active) {
        return null;
      }
      // binds the window to this request: the request carries this value,
      // and the mediator adopts only the window that presents it
      const nonce = crypto.randomUUID();
      const width = Math.min(500, window.innerWidth);
      const height = Math.min(500, window.innerHeight);
      const left = Math.floor(window.screenX + (window.innerWidth - width) / 2);
      const top = Math.floor(
        window.screenY + (window.innerHeight - height) / 2);
      const features =
        'popup=yes,menubar=no,location=no,resizable=no,scrollbars=no,' +
        `status=no,width=${width},height=${height},left=${left},top=${top}`;
      const handle = window.open(
        `${this._handoffUrl}#${nonce}`, '_blank', features);
      if(!handle) {
        return null;
      }
      this._handoffWindowOpen = true;
      return {handle, nonce};
    } catch {
      // ignore; two-click flow remains available
      return null;
    }
  }

  // closes a handoff window that is still open when its request ends, such as
  // one that the mediator did not adopt
  _closeHandoffWindow(handoffWindow) {
    if(!handoffWindow) {
      return;
    }
    const {handle} = handoffWindow;
    this._handoffWindowOpen = false;
    try {
      if(!handle.closed) {
        handle.close();
      }
    } catch {
      // ignore; the window is gone or not ours to close
    }
  }

  async store(credential) {
    if(credential instanceof WebCredential) {
      await this._init;
      const result = await this._remote.store(credential);
      if(!result) {
        // nothing stored
        return null;
      }
      // TODO: validate result
      return new WebCredential(result.dataType, result.data);
    }
    if(this._nativeCredentialsContainer.store) {
      return this._nativeCredentialsContainer.store(credential);
    }
    throw new DOMException('Not implemented.', 'NotSupportedError');
  }
}
