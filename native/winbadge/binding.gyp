{
  "variables": {
    "kits_root%": "<!(node -e \"const fs=require('fs');const c=['C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/Windows Kits/10','C:/Program Files (x86)/Windows Kits/10'];const r=c.find(p=>fs.existsSync(p+'/Include'));console.log(r)\\")",
    "sdk_ver%": "<!(node -e \"const fs=require('fs');const c=['C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/Windows Kits/10','C:/Program Files (x86)/Windows Kits/10'];let v=null;for(const p of c){try{const vs=fs.readdirSync(p+'/Include').filter(x=>/^10\\\\./.test(x)).sort();if(vs.length){v=vs.pop();break}}}catch(e){}}console.log(v||'10.0.28000.0')\")"
  },
  "targets": [
    {
      "target_name": "winbadge",
      "sources": ["src/winbadge.cc"],
      "include_dirs": [
        "<(kits_root)/Include/<(sdk_ver)/cppwinrt",
        "<(kits_root)/Include/<(sdk_ver)/winrt",
        "<(kits_root)/Include/<(sdk_ver)/um",
        "<(kits_root)/Include/<(sdk_ver)/shared",
        "<(kits_root)/Include/<(sdk_ver)/ucrt"
      ],
      "libraries": [
        "<(kits_root)/Lib/<(sdk_ver)/um/x64/WindowsApp.lib"
      ],
      "msvs_settings": {
        "VCCLCompilerTool": {
          "AdditionalOptions": ["/std:c++20", "/EHsc", "/await"]
        }
      },
      "defines": ["NAPI_DISABLE_CPP_EXCEPTIONS"]
    }
  ]
}
