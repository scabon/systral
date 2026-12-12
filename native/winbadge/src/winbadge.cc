// winbadge : badge numérique NATIF de la barre des tâches Windows (pastille
// rendue par le shell, comme Teams) via BadgeUpdateManager — appelable UNIQUEMENT
// depuis un process qui a une identité de package (build MSIX). Hors package,
// CreateBadgeUpdaterForApplication lève 0x80070490.
//
// Electron n'expose pas cette API (app.setBadgeCount n'y est qu'un overlay
// 16x16 via ITaskbarList3::SetOverlayIcon). D'où ce petit addon C++/WinRT.
//
// setBadge(n) : n <= 0 -> Clear ; sinon valeur clampée à 99 puis Update.
// Renvoie { ok, pct } ou { ok:false, error }.

#include <napi.h>

#include <format>
#include <string>

#include <winrt/base.h>
#include <winrt/Windows.Data.Xml.Dom.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.UI.Notifications.h>

namespace {

bool g_apartment_ready = false;

void EnsureApartment() {
  if (g_apartment_ready) return;
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
  } catch (...) {
    // déjà initialisé autrement : on tente quand même
  }
  g_apartment_ready = true;
}

Napi::Value SetBadge(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Object result = Napi::Object::New(env);

  int n = 0;
  if (info.Length() > 0 && info[0].IsNumber()) {
    n = info[0].As<Napi::Number>().Int32Value();
  }

  try {
    EnsureApartment();
    auto updater =
        winrt::Windows::UI::Notifications::BadgeUpdateManager::CreateBadgeUpdaterForApplication();
    if (n <= 0) {
      updater.Clear();
      result.Set("ok", Napi::Boolean::New(env, true));
      result.Set("pct", Napi::Number::New(env, 0));
      return result;
    }
    const int v = n > 99 ? 99 : n;
    winrt::Windows::Data::Xml::Dom::XmlDocument doc;
    doc.LoadXml(winrt::hstring(std::format(L"<badge value=\"{}\"/>", v).c_str()));
    updater.Update(winrt::Windows::UI::Notifications::BadgeNotification(doc));
    result.Set("ok", Napi::Boolean::New(env, true));
    result.Set("pct", Napi::Number::New(env, v));
    return result;
  } catch (const winrt::hresult_error& e) {
    result.Set("ok", Napi::Boolean::New(env, false));
    result.Set(
        "error",
        Napi::String::New(
            env,
            std::format("{} (0x{:08X})", winrt::to_string(e.message()), static_cast<unsigned>(e.code().value))));
    return result;
  } catch (const std::exception& e) {
    result.Set("ok", Napi::Boolean::New(env, false));
    result.Set("error", Napi::String::New(env, e.what()));
    return result;
  }
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("setBadge", Napi::Function::New(env, SetBadge));
  return exports;
}

}  // namespace

NODE_API_MODULE(winbadge, Init)
