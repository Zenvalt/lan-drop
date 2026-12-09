#!/bin/sh
set -e
echo "Adding LAN//DROP APT repository..."
curl -fsSL https://zenvalt.github.io/lan-drop/lan-drop-apt-key.asc \
  | sudo gpg --dearmor --yes -o /usr/share/keyrings/lan-drop.gpg
echo "deb [signed-by=/usr/share/keyrings/lan-drop.gpg arch=amd64] https://zenvalt.github.io/lan-drop/ stable main" \
  | sudo tee /etc/apt/sources.list.d/lan-drop.list >/dev/null
sudo apt update
echo "Done. Now run: sudo apt install lan-drop"
