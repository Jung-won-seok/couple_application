#requires -Version 7.0
# New Saitnal project only. Pass the public project reference and publishable key.
# Sensitive values never go in command arguments, .env files or the parent environment.
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]{20}$')][string]$ProjectRef,
  [Parameter(Mandatory)][ValidatePattern('^sb_publishable_[A-Za-z0-9_-]+$')][string]$PublishableKey
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
$origin = "https://$ProjectRef.supabase.co"
$root = Split-Path -Parent $PSScriptRoot
$nodePath = (Get-Command node.exe -CommandType Application -All |
  Where-Object { $_.Version.Major -eq 24 } | Select-Object -First 1).Source
if (!$nodePath -or !(Test-Path -LiteralPath (Join-Path $root 'node_modules/@supabase/supabase-js/package.json'))) {
  throw 'Node.js 24와 npm ci로 설치한 의존성이 필요해요.'
}

function Invoke-SaitnalSetup($fields) {
  $start = [System.Diagnostics.ProcessStartInfo]::new($nodePath, 'scripts/setup-pair.mjs')
  $start.WorkingDirectory = $root
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.StandardOutputEncoding = [Text.Encoding]::UTF8
  $start.Environment.Clear()
  $start.Environment['SystemRoot'] = $env:SystemRoot
  $start.Environment['NEXT_PUBLIC_SUPABASE_URL'] = $origin
  $start.Environment['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'] = $PublishableKey
  $child = $null
  try {
    foreach ($field in $fields.Keys) { $start.Environment[$field] = $fields[$field].Text }
    $child = [Diagnostics.Process]::Start($start)
    $start.Environment.Clear()
    $result = $child.StandardOutput.ReadToEndAsync()
    $discard = $child.StandardError.ReadToEndAsync()
    if (!$child.WaitForExit(90000)) {
      $child.Kill()
      return $false
    }
    return $child.ExitCode -eq 0 -and $result.Result.Trim() -eq '원석과 야나 계정의 공간 설정을 확인했어요.'
  } finally {
    $start.Environment.Clear()
    if ($child) { $child.Dispose() }
  }
}

$form = [Windows.Forms.Form]::new()
$form.Text = '사잇날 · 신규 계정 설정'
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.Font = [Drawing.Font]::new('Malgun Gothic', 10)
$form.ClientSize = [Drawing.Size]::new(520, 418)
$form.AutoScaleMode = 'Dpi'
$info = [Windows.Forms.Label]::new()
$info.SetBounds(18, 14, 488, 86)
$info.Text = "사잇날 전용 프로젝트 주소를 확인해 주세요."+[Environment]::NewLine+$origin+[Environment]::NewLine+"서로 다른 이메일과 12자 이상의 서로 다른 비밀번호를 입력하세요."
$form.Controls.Add($info)
$labels = [ordered]@{
  SAITNAL_WONSEOK_EMAIL = '원석 이메일'
  SAITNAL_WONSEOK_PASSWORD = '원석 비밀번호'
  SAITNAL_YANA_EMAIL = '야나 이메일'
  SAITNAL_YANA_PASSWORD = '야나 비밀번호'
  SUPABASE_SECRET_KEY = 'Supabase Secret key'
}
$fields = @{}
$top = 104
foreach ($name in $labels.Keys) {
  $caption = [Windows.Forms.Label]::new()
  $caption.SetBounds(18, $top+3, 158, 27)
  $caption.Text = $labels[$name]
  $inputBox = [Windows.Forms.TextBox]::new()
  $inputBox.SetBounds(180, $top, 320, 30)
  $inputBox.UseSystemPasswordChar = !$name.EndsWith('_EMAIL')
  $inputBox.MaxLength = 1024
  $form.Controls.AddRange(@($caption,$inputBox))
  $fields[$name] = $inputBox
  $top += 42
}
$status = [Windows.Forms.Label]::new()
$status.SetBounds(18, 318, 484, 43)
$status.Text = '입력값은 설정에만 사용하며 파일에 저장하지 않아요.'
$form.Controls.Add($status)
$submit = [Windows.Forms.Button]::new()
$submit.SetBounds(300, 366, 200, 35)
$submit.Text = '계정 생성 및 연결'
$form.Controls.Add($submit)
$submit.Add_Click({
  $won = $fields.SAITNAL_WONSEOK_EMAIL.Text.Trim()
  $yana = $fields.SAITNAL_YANA_EMAIL.Text.Trim()
  if ($won -eq $yana -or @($won,$yana).Where({ $_ -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$' }).Count) {
    $status.Text = '서로 다른 두 이메일 주소를 확인해 주세요.'
    return
  }
  if ($fields.SAITNAL_WONSEOK_PASSWORD.TextLength -lt 12 -or $fields.SAITNAL_YANA_PASSWORD.TextLength -lt 12 -or
      $fields.SAITNAL_WONSEOK_PASSWORD.Text -ceq $fields.SAITNAL_YANA_PASSWORD.Text) {
    $status.Text = '비밀번호 두 개는 각각 12자 이상이고 서로 달라야 해요.'
    return
  }
  if (!$fields.SUPABASE_SECRET_KEY.Text.Trim().StartsWith('sb_secret_')) {
    $status.Text = '이 프로젝트에서 발급한 Supabase Secret key를 확인해 주세요.'
    return
  }
  $submit.Enabled = $false
  $status.Text = '인증 설정을 확인하고 두 계정을 연결하고 있어요.'
  $form.Refresh()
  $ok = $false
  try { $ok = Invoke-SaitnalSetup $fields } catch { $ok = $false }
  foreach ($box in $fields.Values) { $box.Clear() }
  if ($ok) {
    $form.DialogResult = 'OK'
    $form.Close()
  } else {
    $status.Text = '완료를 확인하지 못했어요. 네트워크, 인증 설정, 키, 마이그레이션을 확인한 뒤 같은 정보로 다시 시도해 주세요.'
    $submit.Enabled = $true
  }
})
try {
  if ($form.ShowDialog() -eq 'OK') {
    [void][Windows.Forms.MessageBox]::Show('두 계정을 연결했어요. Vercel에는 두 이메일과 Supabase 주소, 공개 키만 등록하세요.', '사잇날')
  }
} finally {
  foreach ($box in $fields.Values) { $box.Clear() }
  $form.Dispose()
}
