class KofemRunner < Formula
  desc "Simulates and builds parts for your KoFEM OS on your own computer"
  homepage "https://github.com/mkofler96/homebrew-kofem"
  url "https://github.com/mkofler96/homebrew-kofem/releases/download/v0.4.0/kofem-runner-0.4.0.tar.gz"
  sha256 "b7dd08829e127ca93b8b224fe28822772748c31f78d3151c61262257e4caefc8"
  license "AGPL-3.0-or-later"

  depends_on :macos

  # What runs it, as its makers built and signed it: the keychain knows it by that signature.
  resource "bun" do
    on_arm do
      url "https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/bun-darwin-aarch64.zip"
      sha256 "b5d6bc2e13caf14e57c89661e89efd073ff16165b41bfe43882616410609cd10"
    end
    on_intel do
      url "https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/bun-darwin-x64.zip"
      sha256 "a4972e778cce4b6a194d7d289f326aa61576d71d80b7a53e9da2f3739566e5fd"
    end
  end

  def install
    # Version 0.3.0 has no kcl yet.
    libexec.install "src", "kofem"
    libexec.install "kcl" if File.directory?("kcl")
    resource("bun").stage { libexec.install "bun" }
    (bin/"kofem-runner").write <<~SH
      #!/bin/sh
      exec "#{opt_libexec}/bun" "#{opt_libexec}/src/main.ts" "$@"
    SH
  end

  service do
    run [opt_bin/"kofem-runner", "run"]
    keep_alive true
    log_path var/"log/kofem-runner.log"
    error_log_path var/"log/kofem-runner.log"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/kofem-runner --version")
    assert_match "Not signed in", shell_output("KOFEM_RUNNER_HOME=#{testpath} #{bin}/kofem-runner status")
  end
end
