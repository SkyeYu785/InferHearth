use crate::error::{AppError, AppResult};

/// Windows DPAPI is used to encrypt deployment API keys at rest. Plaintext is only
/// exposed through the explicit copy command.
#[cfg(windows)]
pub fn protect_secret(secret: &str) -> AppResult<Vec<u8>> {
    use std::ptr;
    use windows_sys::Win32::Foundation::{LocalFree, HLOCAL};
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let bytes = secret.as_bytes();
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(AppError::new(
            "secret_encrypt_failed",
            format!(
                "Windows DPAPI could not encrypt the API key: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    let encrypted =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as HLOCAL);
    }
    Ok(encrypted)
}

#[cfg(windows)]
pub fn unprotect_secret(blob: &[u8]) -> AppResult<String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::{LocalFree, HLOCAL};
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: blob.len() as u32,
        pbData: blob.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(AppError::new(
            "secret_decrypt_failed",
            format!(
                "Windows DPAPI could not decrypt the saved API key: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    let decrypted =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as HLOCAL);
    }
    String::from_utf8(decrypted).map_err(|_| {
        AppError::new(
            "secret_decrypt_failed",
            "The decrypted API key was not valid UTF-8.",
        )
    })
}

#[cfg(not(windows))]
pub fn protect_secret(_secret: &str) -> AppResult<Vec<u8>> {
    Err(AppError::new(
        "unsupported_platform",
        "InferHearth V1 requires Windows.",
    ))
}

#[cfg(not(windows))]
pub fn unprotect_secret(_blob: &[u8]) -> AppResult<String> {
    Err(AppError::new(
        "unsupported_platform",
        "InferHearth V1 requires Windows.",
    ))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let secret = "sk-inferhearth-test-123";
        let encrypted = protect_secret(secret).expect("protect");
        assert!(!encrypted.is_empty());
        assert_ne!(encrypted, secret.as_bytes());
        let decrypted = unprotect_secret(&encrypted).expect("unprotect");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn dpapi_uses_randomized_ciphertext() {
        let first = protect_secret("same-secret").expect("protect");
        let second = protect_secret("same-secret").expect("protect");
        assert_ne!(first, second);
    }
}
