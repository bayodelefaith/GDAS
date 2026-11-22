// A short deny-list of the most common passwords. TODO(GDAS): docs/03 §5 asks for the top 10,000;
// replace this array with that list (one lowercase entry per line) before go-live. The policy code needs no change.
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(
  (
    'password,password1,password12,password123,password1234,passw0rd,p@ssw0rd,p@ssword,123456,1234567,12345678,123456789,1234567890,' +
    '0123456789,qwerty,qwerty123,qwertyuiop,qwerty12345,1q2w3e4r,1q2w3e4r5t,abc123,abcd1234,abcdefgh,letmein,welcome,welcome1,welcome123,' +
    'admin,admin123,admin1234,administrator,changeme,changeme123,iloveyou,monkey,dragon,master,sunshine,princess,football,baseball,' +
    'superman,batman,trustno1,shadow,michael,jennifer,hunter,whatever,freedom,starwars,computer,internet,access,flower,hello123,' +
    'login,passw0rd1,secret,secret123,default,test1234,testing123,guest,guest123,user1234,master123,welcome2024,welcome2025,welcome2026,' +
    'nigeria,nigeria123,nigeria1,lagos123,gdas1234,gdas12345,gdas123456,greendev,agroallied,farmer123,store1234,oda12345,cathedral1,' +
    '11111111,00000000,12341234,11223344,aaaaaaaa,zxcvbnm,zxcvbnm123,asdfghjkl,asdfgh123,qazwsx123,1qaz2wsx,iloveyou1,princess1,' +
    'football1,baseball1,superman1,sunshine1,monkey123,dragon123,letmein123,abc12345,pass1234,pass12345,mypassword,mypassword1'
  ).split(','),
);
