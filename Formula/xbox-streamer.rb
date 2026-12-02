# Homebrew formula for xbox-streamer.
#
# Install:
#   brew tap samstevenson3265-design/xbox-streamer https://github.com/samstevenson3265-design/xbox-streamer
#   brew install --HEAD xbox-streamer
#
# Update to the latest version on GitHub:
#   brew upgrade --fetch-HEAD xbox-streamer
class XboxStreamer < Formula
  desc "Xbox Remote Play: stream your own Xbox to a browser tab"
  homepage "https://github.com/samstevenson3265-design/xbox-streamer"
  license "MIT"
  head "https://github.com/samstevenson3265-design/xbox-streamer.git", branch: "main"

  depends_on "node"

  def install
    # Only the packages needed to run (the player is already built into web/player.js)
    system "npm", "install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund",
           "--cache=#{buildpath}/.npm-cache"
    rm_r buildpath/".npm-cache"

    libexec.install Dir["*"]
    (bin/"xbox-streamer").write_env_script libexec/"bin/xbox-streamer.js",
                                           PATH: "#{Formula["node"].opt_bin}:$PATH"
  end

  def caveats
    <<~EOS
      Sign in once (shows a code to enter at microsoft.com/link):
        xbox-streamer login

      Then stream to a browser tab:
        xbox-streamer stream

      Your sign-in is saved in ~/.config/xbox-streamer/
    EOS
  end

  test do
    assert_match "Usage: xbox-streamer", shell_output("#{bin}/xbox-streamer help")
  end
end
