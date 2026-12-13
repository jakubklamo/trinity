#!/usr/bin/env python3
import os
from pystyle import Colorate, Colors, Center

def clear_screen():
    os.system('cls' if os.name == 'nt' else 'clear')

def show_intro():
    clear_screen()
    intro = """
 _______   _       _ _         
|__   __| (_)     (_) |        
   | |_ __ _ _ __  _| |_ _   _ 
   | | '__| | '_ \| | __| | | |
   | | |  | | | | | | |_| |_| |
   |_|_|  |_|_| |_|_|\__|\__, |
                          __/ |
                         |___/ 

                                    by YourName
"""
    print(Colorate.Vertical(['220;220;220', '200;200;200', '180;180;180', '160;160;160', '140;140;140', '120;120;120', '100;100;100', '80;80;80', '60;60;60', '40;40;40', '20;20;20', '0;0;0', '20;20;20', '40;40;40', '60;60;60', '80;80;80', '100;100;100', '120;120;120', '140;140;140', '160;160;160', '180;180;180', '200;200;200', '220;220;220', '240;240;240'], Center.XCenter(intro)))
    print()

if __name__ == "__main__":
    show_intro()
