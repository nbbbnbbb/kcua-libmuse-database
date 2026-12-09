"use strict";

const cloudGalleryDefaults = {endpoint: null, enabled: false, revision: 0};
const cloudGalleryTimeout = (ms) => typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined;

function applyCloudGalleryDefaults(defaults) {
  if (defaults) galleryDefaults = galleryDisplaySettings({...defaults, folderMode: "open"}, galleryDefaults);
  galleryDisplay = galleryDefaults;
  try {
    galleryDisplay = galleryDisplaySettings(JSON.parse(localStorage.getItem(galleryDisplayKey)), galleryDefaults);
  } catch { /* Personal browser settings are optional. */ }
}

async function readCloudGalleryDefaults() {
  if (!catalogAPI) return null;
  try {
    const endpoint = new URL("./gallery-defaults", catalogAPI);
    const response = await fetch(endpoint, {cache: "no-store", signal: cloudGalleryTimeout(2000)});
    if (!response.ok) return null;
    const result = await response.json();
    if (!Number.isInteger(result?.revision) || result.revision < 0 || typeof result.adminAvailable !== "boolean" ||
        (result.revision > 0 && (!result.defaults || typeof result.defaults !== "object" || Array.isArray(result.defaults)))) return null;
    return {...result, endpoint};
  } catch { return null; }
}

async function restorePublicGalleryDisplay() {
  const [result] = await Promise.all([readCloudGalleryDefaults(), restoreGalleryDisplay()]);
  if (!result) return; // Bundled defaults and the GitHub fallback still work.
  cloudGalleryDefaults.endpoint = result.endpoint;
  cloudGalleryDefaults.enabled = result.adminAvailable;
  cloudGalleryDefaults.revision = result.revision;
  applyCloudGalleryDefaults(result.defaults);
}

function bindCloudGalleryDefaults() {
  const details = $("#galleryPublishSettings");
  if (!details || !cloudGalleryDefaults.enabled) return;
  const fallback = details.querySelector(".hint");
  if (fallback) fallback.textContent =
    "管理キーで確認すると、現在の設定を公開版の既定値として保存できます。保存できない場合は下のGitHub編集も使えます。";
  const host = document.createElement("div");
  host.className = "toolbar";
  host.innerHTML = `<label class="form-stack" id="galleryCloudKeyLabel">公開設定の管理キー
    <input id="galleryCloudKey" type="password" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
    <button type="button" id="galleryCloudVerify">管理権限を確認</button>
    <button type="button" id="galleryCloudSave" hidden>公開版の既定値として保存</button>
    <button type="button" id="galleryCloudLock" hidden>管理操作を終了</button>`;
  details.querySelector("summary").after(host);
  const keyInput = $("#galleryCloudKey");
  const keyLabel = $("#galleryCloudKeyLabel");
  const verify = $("#galleryCloudVerify");
  const save = $("#galleryCloudSave");
  const lock = $("#galleryCloudLock");
  const status = $("#galleryPublishStatus");
  let adminToken = "";
  let pending = false;
  const showAuthority = (authenticated) => {
    keyLabel.hidden = verify.hidden = authenticated;
    save.hidden = lock.hidden = !authenticated;
  };
  const requestAdmin = async (method, key, body) => {
    const response = await fetch(cloudGalleryDefaults.endpoint, {
      method, cache: "no-store", signal: cloudGalleryTimeout(10000),
      headers: {...(body ? {"Content-Type": "application/json"} : {}), Authorization: "Bearer " + key},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const error = new Error(data?.error || "公開用の設定を保存できません。GitHub編集は引き続き使えます。");
      error.status = response.status;
      throw error;
    }
    return data;
  };
  verify.addEventListener("click", async () => {
    if (pending) return;
    const candidate = keyInput.value.trim();
    keyInput.value = "";
    if (!candidate) {
      status.textContent = "公開設定の管理キーを入力してください。";
      return;
    }
    verify.disabled = pending = true;
    try {
      const result = await requestAdmin("POST", candidate);
      if (result.authorized !== true) throw new Error("管理権限を確認できませんでした。");
      adminToken = candidate;
      showAuthority(true);
      status.textContent = "管理権限を確認しました。保存すると、公開版の利用者の既定値が変わります。";
      save.focus();
    } catch (error) {
      status.textContent = error.status === 403 ? "管理キーが一致しません。" : error.message;
      keyInput.focus();
    } finally {
      verify.disabled = pending = false;
    }
  });
  keyInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); verify.click(); }
  });
  lock.addEventListener("click", () => {
    if (pending) return;
    adminToken = "";
    keyInput.value = "";
    showAuthority(false);
    status.textContent = "管理操作を終了しました。";
    keyInput.focus();
  });
  save.addEventListener("click", async () => {
    if (!adminToken || pending) return;
    const form = $("#galleryDisplayForm");
    if (!form.reportValidity()) return;
    save.disabled = lock.disabled = pending = true;
    try {
      const result = await requestAdmin("PUT", adminToken, {
        defaults: readSharedGalleryDisplayForm(form), revision: cloudGalleryDefaults.revision,
      });
      if (!Number.isInteger(result.revision) || !result.defaults) throw new Error("公開用の保存結果を確認できませんでした。");
      cloudGalleryDefaults.revision = result.revision;
      applyCloudGalleryDefaults(result.defaults);
      if (typeof syncGalleryMobileControls === "function") syncGalleryMobileControls();
      if (galleryRoutes.includes(state.route)) renderGallery();
      status.textContent = "公開版の既定値として保存しました。各利用者が個別に保存した表示設定は上書きしません。";
    } catch (error) {
      if (error.status === 403) {
        adminToken = "";
        showAuthority(false);
      }
      status.textContent = error.message;
    } finally {
      save.disabled = lock.disabled = pending = false;
    }
  });
}
