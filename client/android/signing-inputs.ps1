# 校验和签名分开，普通 PR 使用空值和占位符即可覆盖缺失配置的情况。
function Assert-AndroidSigningInputs {
    param([Parameter(Mandatory)][System.Collections.IDictionary]$Values)

    foreach ($name in 'QMDJ_ANDROID_KEYSTORE_BASE64','QMDJ_ANDROID_KEY_ALIAS','QMDJ_ANDROID_STORE_PASSWORD','QMDJ_ANDROID_KEY_PASSWORD') {
        if ([string]::IsNullOrWhiteSpace($Values[$name])) {
            throw "缺少 $name，停止发布。"
        }
    }
    if ($Values['QMDJ_ANDROID_KEY_ALIAS'] -eq 'androiddebugkey') {
        throw '调试签名不能用于正式发布。'
    }
}
