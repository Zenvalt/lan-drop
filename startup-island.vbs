Set ws = CreateObject("WScript.Shell")
ws.Run """C:\Program Files\nodejs\node.exe"" ""C:\Users\amzgo\lan-drop\server.js""", 0, False
WScript.Sleep 2000
ws.Run """C:\Users\amzgo\lan-drop\node_modules\electron\dist\electron.exe"" ""C:\Users\amzgo\lan-drop\electron-island\main.js""", 0, False
